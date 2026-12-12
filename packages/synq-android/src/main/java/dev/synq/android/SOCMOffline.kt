package dev.synq.android

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.net.ServerSocket
import java.net.Socket
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec
import kotlin.concurrent.thread

/** SOCM = Synq Offline Calling Method. Direct LAN transport; no WebRTC, server, STUN or TURN. */
public class SOCMOfflineTransport(context: Context, public val peerId: String) {
    public data class Frame(val type: Int, val sequence: Long, val from: String, val to: String, val callId: String, val payload: ByteArray)
    public var onFrame: ((Frame) -> Unit)? = null
    public var onPeerFound: ((String) -> Unit)? = null
    public var onListening: ((Int) -> Unit)? = null
    public var onError: ((Throwable) -> Unit)? = null
    /** Must return the 32-byte shared contact key for this peer. */
    public var proximityKeyProvider: ((String) -> ByteArray?)? = null
    private val app = context.applicationContext
    private val nsd = app.getSystemService(Context.NSD_SERVICE) as NsdManager
    private val running = AtomicBoolean(false)
    private val peers = ConcurrentHashMap<String, Socket>()
    private val writers = ConcurrentHashMap<String, DataOutputStream>()
    private val executor = Executors.newCachedThreadPool()
    private var server: ServerSocket? = null
    private var registration: NsdManager.RegistrationListener? = null
    private var discovery: NsdManager.DiscoveryListener? = null
    private val sequence = java.util.concurrent.atomic.AtomicLong(1)
    private val approvedPeers = ConcurrentHashMap.newKeySet<String>()
    private val proximityHelloSent = ConcurrentHashMap.newKeySet<String>()
    private val frameListeners = CopyOnWriteArrayList<(Frame) -> Unit>()
    private val cellularPaths = ConcurrentHashMap<String, SOCMCellularTransport>()
    @Volatile private var localProximityPoint: SOCMProximity.Point? = null
    public val listeningPort: Int? get() = server?.localPort

    /** Set a fresh, user-consented location before start(); discovery fails closed without it. */
    public fun setLocalProximityPoint(point: SOCMProximity.Point) {
        require(point.latitude.isFinite() && point.longitude.isFinite() && kotlin.math.abs(point.latitude) <= 90 && kotlin.math.abs(point.longitude) <= 180)
        check(!running.get()) { "Set the local proximity point before starting SOCM" }
        localProximityPoint = point
    }

    /** The host app must already have obtained location permission. */
    public fun setLocalProximityPoint(proximity: SOCMProximity) {
        val point = proximity.lastKnownPoint() ?: throw SecurityException("A fresh location permission and cached fix are required")
        setLocalProximityPoint(point)
    }

    public fun addFrameListener(listener: (Frame) -> Unit): AutoCloseable {
        frameListeners.add(listener)
        return AutoCloseable { frameListeners.remove(listener) }
    }

    private fun dispatchFrame(frame: Frame) {
        onFrame?.invoke(frame)
        frameListeners.forEach { listener -> runCatching { listener(frame) }.onFailure { onError?.invoke(it) } }
    }

    init { require(peerId.isNotBlank() && peerId.toByteArray().size <= 40) { "SOCM discovery IDs must be at most 40 UTF-8 bytes" } }

    public fun start() {
        check(localProximityPoint != null) { "Set a fresh, consented location before starting SOCM" }
        check(proximityKeyProvider != null) { "Configure proximityKeyProvider before starting SOCM" }
        if (!running.compareAndSet(false, true)) return
        executor.execute {
            try {
                val listener = ServerSocket(0); server = listener
                onListening?.invoke(listener.localPort)
                val info = NsdServiceInfo().apply { serviceName = "socm-" + java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(peerId.toByteArray(Charsets.UTF_8)); serviceType = SERVICE_TYPE; port = listener.localPort }
                val reg = object : NsdManager.RegistrationListener {
                    override fun onServiceRegistered(serviceInfo: NsdServiceInfo) {}
                    override fun onRegistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) { onError?.invoke(IllegalStateException("SOCM advertise failed: $errorCode")) }
                    override fun onServiceUnregistered(serviceInfo: NsdServiceInfo) {}
                    override fun onUnregistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) { onError?.invoke(IllegalStateException("SOCM unadvertise failed: $errorCode")) }
                }
                registration = reg; nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, reg)
                while (running.get()) {
                    val socket = listener.accept()
                    socket.tcpNoDelay = true
                    executor.execute { readLoop(socket, null) }
                }
            } catch (t: Throwable) { if (running.get()) onError?.invoke(t) }
        }
        val listener = object : NsdManager.DiscoveryListener {
            override fun onDiscoveryStarted(serviceType: String) {}
            override fun onServiceFound(service: NsdServiceInfo) {
                if (!service.serviceName.startsWith("socm-")) return
                try { nsd.resolveService(service, object : NsdManager.ResolveListener {
                    override fun onResolveFailed(info: NsdServiceInfo, errorCode: Int) { onError?.invoke(IllegalStateException("SOCM resolve failed: $errorCode")) }
                    override fun onServiceResolved(info: NsdServiceInfo) {
                        val remote = runCatching { String(java.util.Base64.getUrlDecoder().decode(info.serviceName.removePrefix("socm-")), Charsets.UTF_8) }.getOrNull() ?: return
                        if (remote.isBlank() || remote == peerId) return
                        executor.execute {
                            try {
                                val socket = Socket(info.host, info.port); socket.tcpNoDelay = true
                                attach(remote, socket)
                            } catch (t: Throwable) { if (running.get()) onError?.invoke(t) }
                        }
                    }
                }) } catch (t: Throwable) { onError?.invoke(t) }
            }
            override fun onServiceLost(service: NsdServiceInfo) {}
            override fun onDiscoveryStopped(serviceType: String) {}
            override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) { onError?.invoke(IllegalStateException("SOCM discovery failed: $errorCode")); runCatching { nsd.stopServiceDiscovery(this) } }
            override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) { onError?.invoke(IllegalStateException("SOCM discovery stop failed: $errorCode")) }
        }
        discovery = listener
        nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
    }

    private fun attach(remote: String?, socket: Socket) {
        if (!running.get()) { socket.close(); return }
        if (remote != null) {
            val previous = peers.putIfAbsent(remote, socket)
            if (previous != null) { socket.close(); return }
            writers[remote] = DataOutputStream(BufferedOutputStream(socket.getOutputStream()))
        }
        executor.execute { readLoop(socket, remote) }
        if (remote != null) sendProximityHello(remote)
    }

    private fun readLoop(socket: Socket, knownPeer: String?) {
        var key = knownPeer
        try {
            val input = DataInputStream(BufferedInputStream(socket.getInputStream()))
            while (running.get() && !socket.isClosed) {
                val length = input.readInt()
                require(length in MIN_FRAME_BYTES..MAX_FRAME_BYTES) { "SOCM frame length out of range" }
                val body = ByteArray(length); input.readFully(body)
                val frame = decode(body)
                if (frame.to != peerId) continue
                if (key == null) { key = frame.from; attachIncomingSocket(frame.from, socket) }
                if (frame.from != key) continue
                if (frame.type == TYPE_PROXIMITY) {
                    if (!acceptProximityFrame(frame, socket)) break
                    continue
                }
                if (key !in approvedPeers) { onError?.invoke(SecurityException("SOCM peer failed the 15 km proximity handshake")); break }
                dispatchFrame(frame)
            }
        } catch (t: Throwable) { if (running.get() && t !is java.net.SocketException) onError?.invoke(t) }
        finally { if (key != null) { peers.remove(key, socket); writers.remove(key) }; runCatching { socket.close() } }
    }

    private fun attachIncomingSocket(remote: String, socket: Socket) {
        val existing = peers.putIfAbsent(remote, socket)
        if (existing != null && existing !== socket) { runCatching { socket.close() }; return }
        writers.putIfAbsent(remote, DataOutputStream(BufferedOutputStream(socket.getOutputStream())))
        sendProximityHello(remote)
    }

    public fun send(type: Int, to: String, callId: String, payload: ByteArray = ByteArray(0)) {
        require(type in TYPE_INVITE..TYPE_VOIDMESH && payload.size <= MAX_PAYLOAD)
        if (type != TYPE_PROXIMITY) require(to in approvedPeers) { "SOCM peer has not passed the 15 km proximity check" }
        val socket = peers[to] ?: throw IllegalStateException("SOCM peer is not connected on the local network")
        val body = encode(Frame(type, sequence.getAndIncrement(), peerId, to, callId, payload))
        synchronized(socket) {
            val out = writers[to] ?: throw IllegalStateException("SOCM output is unavailable")
            out.writeInt(body.size); out.write(body); out.flush()
        }
    }

    private fun sendProximityHello(to: String) {
        if (!proximityHelloSent.add(to)) return
        val point = localProximityPoint ?: run { onError?.invoke(SecurityException("Set a consented location before SOCM discovery")); return }
        val key = proximityKeyProvider?.invoke(to)?.takeIf { it.size == 32 }
            ?: run { onError?.invoke(SecurityException("A 32-byte shared peer key is required for encrypted proximity exchange")); return }
        val id = UUID.randomUUID().toString()
        val clear = ByteBuffer.allocate(16).order(ByteOrder.BIG_ENDIAN).putDouble(point.latitude).putDouble(point.longitude).array()
        val payload = SynqSGN.sealFrame(key, id, clear)
        runCatching { send(TYPE_PROXIMITY, to, id, payload) }.onFailure { onError?.invoke(it) }
    }

    private fun acceptProximityFrame(frame: Frame, socket: Socket): Boolean {
        val local = localProximityPoint ?: return false
        val key = proximityKeyProvider?.invoke(frame.from)?.takeIf { it.size == 32 } ?: return false
        val clear = runCatching { SynqSGN.openFrame(key, frame.callId, frame.payload) }.getOrNull() ?: return false
        if (clear.size != 16) return false
        val b = ByteBuffer.wrap(clear).order(ByteOrder.BIG_ENDIAN)
        val remote = SOCMProximity.Point(b.double, b.double)
        if (!SOCMProximity(app).isWithinRange(local, remote)) {
            onError?.invoke(SecurityException("SOCM peer is outside the 15 km offline range"))
            peers.remove(frame.from, socket); writers.remove(frame.from); runCatching { socket.close() }
            return false
        }
        val firstApproval = approvedPeers.add(frame.from)
        sendProximityHello(frame.from)
        if (firstApproval) onPeerFound?.invoke(frame.from)
        return true
    }

    /** Attach a known, reachable remote endpoint to the same frame path used by calls and messages. */
    public fun connectCellularPeer(host: String, port: Int, remotePeerId: String, policy: SOCMMobileDataPolicy, onConnected: (() -> Unit)? = null, onFailure: ((Throwable) -> Unit)? = null) {
        require(running.get()) { "Start SOCM before connecting a peer" }
        require(remotePeerId.isNotBlank() && host.isNotBlank() && port in 1..65535)
        if (peers.containsKey(remotePeerId)) { onConnected?.invoke(); return }
        val path = SOCMCellularTransport(app, policy)
        val previous = cellularPaths.putIfAbsent(remotePeerId, path)
        if (previous != null) { onFailure?.invoke(IllegalStateException("A cellular connection attempt already exists for this peer")); return }
        path.connect(host, port, object : SOCMCellularTransport.Callback {
            override fun onConnected(socket: Socket) {
                attach(remotePeerId, socket)
                onConnected?.invoke()
            }
            override fun onError(error: Throwable) { cellularPaths.remove(remotePeerId); path.close(); onFailure?.invoke(error) }
            override fun onConsentRequired() { cellularPaths.remove(remotePeerId); path.close(); onFailure?.invoke(SecurityException("Cellular consent is required")) }
        })
    }

    /** Send an authenticated encrypted text message to an already-connected SOCM peer. */
    public fun sendMessage(to: String, text: String, sessionKey: ByteArray) {
        require(text.isNotBlank() && sessionKey.size == 32)
        val id = UUID.randomUUID().toString()
        val sealed = SynqSGN.sealFrame(sessionKey, id, text.toByteArray(Charsets.UTF_8))
        send(TYPE_MESSAGE, to, id, sealed)
    }

    public fun openMessage(frame: Frame, sessionKey: ByteArray): String {
        require(frame.type == TYPE_MESSAGE)
        return String(SynqSGN.openFrame(sessionKey, frame.callId, frame.payload), Charsets.UTF_8)
    }

    /** Send one encrypted file/image chunk. Larger assets must be chunked by the caller. */
    public fun sendAttachment(to: String, bytes: ByteArray, image: Boolean, sessionKey: ByteArray) {
        require(bytes.isNotEmpty() && sessionKey.size == 32 && bytes.size <= MAX_PAYLOAD - 28)
        val id = UUID.randomUUID().toString()
        val sealed = SynqSGN.sealFrame(sessionKey, id, bytes)
        send(if (image) TYPE_IMAGE else TYPE_FILE, to, id, sealed)
    }

    public fun openAttachment(frame: Frame, sessionKey: ByteArray): ByteArray {
        require(frame.type == TYPE_FILE || frame.type == TYPE_IMAGE)
        return SynqSGN.openFrame(sessionKey, frame.callId, frame.payload)
    }

    public fun stop() {
        if (!running.compareAndSet(true, false)) return
        runCatching { discovery?.let { nsd.stopServiceDiscovery(it) } }
        runCatching { registration?.let { nsd.unregisterService(it) } }
        runCatching { server?.close() }; peers.values.forEach { runCatching { it.close() } }
        peers.clear(); writers.clear(); approvedPeers.clear(); proximityHelloSent.clear(); cellularPaths.values.forEach { it.close() }; cellularPaths.clear(); executor.shutdownNow()
    }

    private fun encode(frame: Frame): ByteArray {
        val from = frame.from.toByteArray(Charsets.UTF_8); val to = frame.to.toByteArray(Charsets.UTF_8)
        val call = UUID.fromString(frame.callId)
        require(from.size in 1..64 && to.size in 1..64 && frame.payload.size <= MAX_PAYLOAD)
        val b = ByteBuffer.allocate(HEADER + from.size + to.size + 16 + frame.payload.size).order(ByteOrder.BIG_ENDIAN)
        b.put(byteArrayOf(83,79,67,77)).put(1).put(frame.type.toByte()).putShort(0)
            .putLong(frame.sequence).put(from.size.toByte()).put(to.size.toByte()).putInt(frame.payload.size)
            .putLong(call.mostSignificantBits).putLong(call.leastSignificantBits).put(from).put(to).put(frame.payload)
        return b.array()
    }

    private fun decode(bytes: ByteArray): Frame {
        require(bytes.size >= HEADER && bytes.copyOfRange(0,4).contentEquals(byteArrayOf(83,79,67,77)))
        val b=ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN); b.position(4)
        require((b.get().toInt() and 255)==1) { "SOCM version mismatch" }
        val type=b.get().toInt() and 255; require(type in TYPE_INVITE..TYPE_VOIDMESH)
        require(b.short.toInt()==0)
        val seq=b.long; val fl=b.get().toInt() and 255; val tl=b.get().toInt() and 255; val pl=b.int
        val call=UUID(b.long,b.long)
        require(fl in 1..64 && tl in 1..64 && pl in 0..MAX_PAYLOAD && bytes.size==HEADER+fl+tl+pl)
        val f=ByteArray(fl); b.get(f); val t=ByteArray(tl); b.get(t); val p=ByteArray(pl); b.get(p)
        return Frame(type,seq,String(f,Charsets.UTF_8),String(t,Charsets.UTF_8),call.toString(),p)
    }

    public companion object {
        public const val TYPE_INVITE=1; public const val TYPE_ACCEPT=2; public const val TYPE_REJECT=3; public const val TYPE_END=4; public const val TYPE_AUDIO=5; public const val TYPE_MESSAGE=6; public const val TYPE_FILE=7; public const val TYPE_IMAGE=8; public const val TYPE_PROXIMITY=9; public const val TYPE_VOIDMESH=10
        private const val SERVICE_TYPE="_synq-socm._tcp."
        private const val HEADER=38
        private const val MIN_FRAME_BYTES=HEADER+2
        private const val MAX_PAYLOAD=60*1024
        private const val MAX_FRAME_BYTES=HEADER+128+MAX_PAYLOAD
    }
}

/** Encrypted Opus voice call carried by SOCM's direct local-network transport. */
public class SOCMOfflineCallSession(
    context: Context,
    private val transport: SOCMOfflineTransport,
    private val peerId: String,
    callId: String? = null,
    sessionKey: ByteArray,
    private val onIncomingCall: () -> Unit = {},
    private val onEnded: () -> Unit = {},
    private val onError: (Throwable) -> Unit = {}
) {
    private val key = sessionKey.copyOf()
    @Volatile private var activeCallId: String? = callId
    private lateinit var audio: SynqEncryptedSNC
    private var active = false
    init {
        require(key.size == 32)
        audio = SynqEncryptedSNC(context, { opus, timestamp ->
            val id = activeCallId
            if (active && id != null) try {
                val clear = ByteBuffer.allocate(8 + opus.size).order(ByteOrder.BIG_ENDIAN).putLong(timestamp).put(opus).array()
                val sealed = SynqSGN.sealFrame(key, id, clear)
                transport.send(SOCMOfflineTransport.TYPE_AUDIO, peerId, id, sealed)
            } catch (t: Throwable) { onError(t) }
        }, onError)
        transport.onFrame = { frame ->
            if (frame.from == peerId) {
                try {
                    if (frame.type == SOCMOfflineTransport.TYPE_INVITE && activeCallId == null) activeCallId = frame.callId
                    if (frame.callId == activeCallId) {
                        when(frame.type) {
                            SOCMOfflineTransport.TYPE_INVITE -> onIncomingCall()
                            SOCMOfflineTransport.TYPE_ACCEPT -> startAudio()
                            SOCMOfflineTransport.TYPE_REJECT, SOCMOfflineTransport.TYPE_END -> finish()
                            SOCMOfflineTransport.TYPE_AUDIO -> if (active) {
                                val clear = SynqSGN.openFrame(key, currentCallId(), frame.payload)
                                require(clear.size > 8)
                                val b = ByteBuffer.wrap(clear).order(ByteOrder.BIG_ENDIAN); val ts = b.long
                                val opus = ByteArray(b.remaining()); b.get(opus); audio.receiveOpus(opus, ts)
                            }
                        }
                    }
                } catch (t: Throwable) { onError(t) }
            }
        }
    }
    private fun currentCallId(): String = activeCallId ?: UUID.randomUUID().toString().also { activeCallId = it }
    public fun call() { transport.send(SOCMOfflineTransport.TYPE_INVITE,peerId,currentCallId()) }
    public fun accept() { transport.send(SOCMOfflineTransport.TYPE_ACCEPT,peerId,currentCallId()); startAudio() }
    public fun reject() { transport.send(SOCMOfflineTransport.TYPE_REJECT,peerId,currentCallId()); finish() }
    public fun end() { runCatching { transport.send(SOCMOfflineTransport.TYPE_END,peerId,currentCallId()) }; finish() }
    private fun startAudio() { if (active) return; audio.start(); active=true }
    private fun finish() { active=false; audio.stop(); key.fill(0); onEnded() }
}


/** Encrypted remote/local SOCM messaging on the same approved peer transport used by calls. */
public class SOCMOfflineMessagingSession(
    private val transport: SOCMOfflineTransport,
    private val peerId: String,
    sessionKey: ByteArray
) : AutoCloseable {
    private val key = sessionKey.copyOf()
    private val registration: AutoCloseable
    public var onMessage: ((String) -> Unit)? = null
    public var onAttachment: ((isImage: Boolean, bytes: ByteArray) -> Unit)? = null
    public var onError: ((Throwable) -> Unit)? = null

    init {
        require(key.size == 32)
        registration = transport.addFrameListener { frame ->
            if (frame.from == peerId) try {
                when (frame.type) {
                    SOCMOfflineTransport.TYPE_MESSAGE -> onMessage?.invoke(transport.openMessage(frame, key))
                    SOCMOfflineTransport.TYPE_FILE, SOCMOfflineTransport.TYPE_IMAGE ->
                        onAttachment?.invoke(frame.type == SOCMOfflineTransport.TYPE_IMAGE, transport.openAttachment(frame, key))
                }
            } catch (t: Throwable) { onError?.invoke(t) }
        }
    }

    public fun sendMessage(text: String) = transport.sendMessage(peerId, text, key)
    public fun sendFileChunk(bytes: ByteArray) = transport.sendAttachment(peerId, bytes, false, key)
    public fun sendImageChunk(bytes: ByteArray) = transport.sendAttachment(peerId, bytes, true, key)

    override fun close() {
        registration.close()
        key.fill(0)
    }
}
