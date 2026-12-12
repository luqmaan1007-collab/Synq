package dev.synq.android

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.net.ServerSocket
import java.net.Socket
import java.net.InetSocketAddress
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong

/**
 * SOCM direct cellular transport. No WebRTC, STUN, TURN, relay or Synq-hosted endpoint.
 *
 * Peers must exchange a reachable host/port out of band. Carrier NAT/firewalls can prevent
 * inbound reachability; this transport deliberately does not pretend otherwise.
 * Every frame is SGN/AES-GCM protected using the pairwise key returned by keyForPeer.
 */
public class SOCMCellularTransport(
    context: Context,
    public val peerId: String,
    private val keyForPeer: (String) -> ByteArray?,
    private val allowCellular: () -> Boolean = { true }
) {
    public data class Frame(
        val type: Int, val sequence: Long, val from: String, val to: String,
        val id: String, val payload: ByteArray
    )

    public var onFrame: ((Frame) -> Unit)? = null
    public var onCellularAvailable: (() -> Unit)? = null
    private val frameListeners = ConcurrentHashMap<String, (Frame) -> Unit>()
    public fun addFrameListener(listener: (Frame) -> Unit): AutoCloseable {
        val id = UUID.randomUUID().toString(); frameListeners[id] = listener
        return AutoCloseable { frameListeners.remove(id) }
    }
    private fun dispatchFrame(frame: Frame) { onFrame?.invoke(frame); frameListeners.values.forEach { it(frame) } }
    public var onReady: ((Int) -> Unit)? = null
    public var onPeerConnected: ((String) -> Unit)? = null
    public var onError: ((Throwable) -> Unit)? = null

    private val app = context.applicationContext
    private val connectivity = app.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            if (!allowCellular()) return
            cellularNetwork = network
            onCellularAvailable?.invoke()
            startListenerIfRequested()
            pendingConnections.entries.toList().forEach { entry ->
                if (pendingConnections.remove(entry.key, entry.value)) {
                    connect(entry.key, entry.value.first, entry.value.second)
                }
            }
        }
        override fun onLost(network: Network) {
            if (cellularNetwork == network) cellularNetwork = null
        }
        override fun onUnavailable() {
            onError?.invoke(IllegalStateException("Mobile data is unavailable or disabled"))
        }
    }
    @Volatile private var cellularNetwork: Network? = null
    public val isCellularAvailable: Boolean get() = cellularNetwork != null
    private val pendingConnections = ConcurrentHashMap<String, Pair<String, Int>>()
    @Volatile private var listener: ServerSocket? = null
    @Volatile private var requestedPort: Int? = null
    @Volatile private var closed = false
    private val sequence = AtomicLong(1)
    private val sockets = ConcurrentHashMap<String, Socket>()
    private val writers = ConcurrentHashMap<String, DataOutputStream>()
    private val executor = Executors.newFixedThreadPool(8)

    init {
        require(peerId.isNotBlank() && peerId.toByteArray().size <= 64)
        if (allowCellular()) {
            val request = NetworkRequest.Builder()
                .addTransportType(NetworkCapabilities.TRANSPORT_CELLULAR)
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            try {
                connectivity.requestNetwork(request, callback)
            } catch (t: Throwable) {
                onError?.invoke(t)
            }
        }
    }

    /** Starts an inbound TCP listener. Share the returned port with a trusted peer out of band. */
    public fun listen(port: Int = 0) {
        require(port in 0..65535)
        requestedPort = port
        startListenerIfRequested()
    }

    private fun startListenerIfRequested() {
        val port = requestedPort ?: return
        if (closed || !allowCellular() || listener != null || cellularNetwork == null) return
        executor.execute {
            try {
                if (closed || listener != null) return@execute
                val server = ServerSocket()
                server.reuseAddress = true
                server.bind(InetSocketAddress(port))
                listener = server
                onReady?.invoke(server.localPort)
                while (!closed && !server.isClosed) {
                    val socket = server.accept()
                    socket.tcpNoDelay = true
                    executor.execute { readLoop(socket, null) }
                }
            } catch (t: Throwable) {
                if (!closed) onError?.invoke(t)
            }
        }
    }

    /** Connects to a peer's public/reachable TCP address over the cellular Network. */
    public fun connect(remotePeerId: String, host: String, port: Int) {
        require(remotePeerId.isNotBlank() && remotePeerId != peerId)
        require(host.isNotBlank() && port in 1..65535)
        executor.execute {
            try {
                if (!allowCellular()) throw IllegalStateException("Cellular use is disabled in app preferences")
                val network = cellularNetwork
                if (network == null) {
                    pendingConnections[remotePeerId] = host to port
                    return@execute
                }
                val socket = network.socketFactory.createSocket()
                socket.tcpNoDelay = true
                socket.connect(InetSocketAddress(host, port), CONNECT_TIMEOUT_MS)
                attach(remotePeerId, socket)
            } catch (t: Throwable) {
                if (!closed) onError?.invoke(t)
            }
        }
    }

    private fun attach(remote: String, socket: Socket) {
        val previous = sockets.putIfAbsent(remote, socket)
        if (previous != null) { socket.close(); return }
        writers[remote] = DataOutputStream(BufferedOutputStream(socket.getOutputStream()))
        onPeerConnected?.invoke(remote)
        readLoop(socket, remote)
    }

    private fun readLoop(socket: Socket, knownPeer: String?) {
        var remote = knownPeer
        try {
            val input = DataInputStream(BufferedInputStream(socket.getInputStream()))
            while (!closed && !socket.isClosed) {
                val size = input.readInt()
                require(size in MIN_FRAME..MAX_FRAME) { "SOCM cellular frame length out of range" }
                val body = ByteArray(size)
                input.readFully(body)
                val frame = decode(body)
                require(frame.to == peerId) { "SOCM cellular recipient mismatch" }
                if (remote == null) {
                    remote = frame.from
                    val existing = sockets.putIfAbsent(remote, socket)
                    if (existing != null && existing !== socket) throw IllegalStateException("Duplicate peer connection")
                    writers.putIfAbsent(remote, DataOutputStream(BufferedOutputStream(socket.getOutputStream())))
                    onPeerConnected?.invoke(remote)
                }
                require(frame.from == remote) { "SOCM cellular sender mismatch" }
                val key = keyForPeer(remote) ?: throw IllegalStateException("No trusted SGN key for peer")
                val clear = SynqSGN.openFrame(key, frame.id, frame.payload)
                dispatchFrame(frame.copy(payload = clear))
            }
        } catch (t: Throwable) {
            if (!closed && t !is java.net.SocketException) onError?.invoke(t)
        } finally {
            if (remote != null) {
                sockets.remove(remote, socket)
                writers.remove(remote)
            }
            runCatching { socket.close() }
        }
    }

    /** Types: 1 invite, 2 accept, 3 reject, 4 end, 5 audio, 6 video, 7 text, 8 image, 9 file. */
    public fun send(type: Int, to: String, id: String, payload: ByteArray) {
        require(allowCellular()) { "Cellular use is disabled in app preferences" }
        require(type in TYPE_INVITE..TYPE_FILE)
        require(payload.size <= MAX_PAYLOAD)
        val socket = sockets[to] ?: throw IllegalStateException("Peer is not connected")
        val key = keyForPeer(to) ?: throw IllegalStateException("No trusted SGN key for peer")
        val sealed = SynqSGN.sealFrame(key, id, payload)
        val body = encode(Frame(type, sequence.getAndIncrement(), peerId, to, id, sealed))
        synchronized(socket) {
            val out = writers[to] ?: throw IllegalStateException("SOCM cellular output is unavailable")
            out.writeInt(body.size)
            out.write(body)
            out.flush()
        }
    }

    public fun sendText(to: String, messageId: String = UUID.randomUUID().toString(), text: String) {
        require(text.isNotBlank())
        send(TYPE_TEXT, to, messageId, text.toByteArray(Charsets.UTF_8))
    }
    public fun sendImage(to: String, transferId: String = UUID.randomUUID().toString(), image: ByteArray) =
        send(TYPE_IMAGE, to, transferId, image)
    public fun sendFile(to: String, transferId: String = UUID.randomUUID().toString(), file: ByteArray) =
        send(TYPE_FILE, to, transferId, file)
    public fun sendVideoFrame(to: String, frameId: String = UUID.randomUUID().toString(), encodedFrame: ByteArray) =
        send(TYPE_VIDEO, to, frameId, encodedFrame)

    public fun close() {
        if (closed) return
        closed = true
        runCatching { connectivity.unregisterNetworkCallback(callback) }
        runCatching { listener?.close() }
        sockets.values.forEach { runCatching { it.close() } }
        sockets.clear(); writers.clear(); frameListeners.clear(); pendingConnections.clear(); executor.shutdownNow()
    }

    private fun encode(frame: Frame): ByteArray {
        val from = frame.from.toByteArray(Charsets.UTF_8)
        val to = frame.to.toByteArray(Charsets.UTF_8)
        val id = UUID.fromString(frame.id)
        require(from.size in 1..64 && to.size in 1..64 && frame.payload.size <= MAX_PAYLOAD + 28)
        val b = ByteBuffer.allocate(HEADER + from.size + to.size + frame.payload.size).order(ByteOrder.BIG_ENDIAN)
        b.put(byteArrayOf(83,79,67,77)).put(1).put(frame.type.toByte()).putShort(0)
            .putLong(frame.sequence).put(from.size.toByte()).put(to.size.toByte()).putInt(frame.payload.size)
            .putLong(id.mostSignificantBits).putLong(id.leastSignificantBits).put(from).put(to).put(frame.payload)
        return b.array()
    }

    private fun decode(bytes: ByteArray): Frame {
        require(bytes.size >= HEADER && bytes.copyOfRange(0,4).contentEquals(byteArrayOf(83,79,67,77)))
        val b = ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN); b.position(4)
        require((b.get().toInt() and 255) == 1)
        val type = b.get().toInt() and 255; require(type in TYPE_INVITE..TYPE_FILE)
        require(b.short.toInt() == 0)
        val seq = b.long; val fl = b.get().toInt() and 255; val tl = b.get().toInt() and 255; val pl = b.int
        val id = UUID(b.long, b.long)
        require(fl in 1..64 && tl in 1..64 && pl in 28..MAX_PAYLOAD+28 && bytes.size == HEADER+fl+tl+pl)
        val f = ByteArray(fl); b.get(f); val t = ByteArray(tl); b.get(t); val p = ByteArray(pl); b.get(p)
        return Frame(type, seq, String(f,Charsets.UTF_8), String(t,Charsets.UTF_8), id.toString(), p)
    }

    public companion object {
        public const val TYPE_INVITE=1; public const val TYPE_ACCEPT=2; public const val TYPE_REJECT=3
        public const val TYPE_END=4; public const val TYPE_AUDIO=5; public const val TYPE_VIDEO=6
        public const val TYPE_TEXT=7; public const val TYPE_IMAGE=8; public const val TYPE_FILE=9
        private const val HEADER=38
        private const val MIN_FRAME=HEADER+2+28
        private const val MAX_PAYLOAD=8*1024*1024
        private const val MAX_FRAME=HEADER+128+MAX_PAYLOAD+28
        private const val CONNECT_TIMEOUT_MS=10_000
    }
}

/** Encrypted voice call session using the direct cellular transport. */
public class SOCMCellularCallSession(
    context: Context,
    private val transport: SOCMCellularTransport,
    private val peerId: String,
    private val callId: String = UUID.randomUUID().toString(),
    private val onIncomingCall: () -> Unit = {},
    private val onEnded: () -> Unit = {},
    private val onError: (Throwable) -> Unit = {}
) {
    private lateinit var audio: SynqEncryptedSNC
    @Volatile private var active = false
    private lateinit var frameSubscription: AutoCloseable

    init {
        audio = SynqEncryptedSNC(context, { opus, timestamp ->
            if (active) try {
                val payload = ByteBuffer.allocate(8 + opus.size).order(ByteOrder.BIG_ENDIAN).putLong(timestamp).put(opus).array()
                transport.send(SOCMCellularTransport.TYPE_AUDIO, peerId, callId, payload)
            } catch (t: Throwable) { onError(t) }
        }, onError)
        frameSubscription = transport.addFrameListener { frame ->
            if (frame.from == peerId && frame.id == callId) try {
                when (frame.type) {
                    SOCMCellularTransport.TYPE_INVITE -> onIncomingCall()
                    SOCMCellularTransport.TYPE_ACCEPT -> startAudio()
                    SOCMCellularTransport.TYPE_REJECT, SOCMCellularTransport.TYPE_END -> finish()
                    SOCMCellularTransport.TYPE_AUDIO -> if (active) {
                        require(frame.payload.size > 8)
                        val b = ByteBuffer.wrap(frame.payload).order(ByteOrder.BIG_ENDIAN)
                        val timestamp = b.long
                        val opus = ByteArray(b.remaining()); b.get(opus)
                        audio.receiveOpus(opus, timestamp)
                    }
                }
            } catch (t: Throwable) { onError(t) }
        }
    }

    public fun call() = transport.send(SOCMCellularTransport.TYPE_INVITE, peerId, callId, ByteArray(0))
    public fun accept() { transport.send(SOCMCellularTransport.TYPE_ACCEPT, peerId, callId, ByteArray(0)); startAudio() }
    public fun reject() { transport.send(SOCMCellularTransport.TYPE_REJECT, peerId, callId, ByteArray(0)); finish() }
    public fun end() { runCatching { transport.send(SOCMCellularTransport.TYPE_END, peerId, callId, ByteArray(0)) }; finish() }
    private fun startAudio() { if (active) return; audio.start(); active = true }
    private fun finish() { active = false; audio.stop(); if (::frameSubscription.isInitialized) frameSubscription.close(); onEnded() }
}
