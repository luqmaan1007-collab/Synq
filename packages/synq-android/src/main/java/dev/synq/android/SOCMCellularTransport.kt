package dev.synq.android

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import java.net.Socket
import java.util.concurrent.Executors
import java.util.concurrent.ExecutorService
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Optional direct cellular TCP path for a peer that is already reachable at a
 * user/application supplied host and port. It does not discover peers or bypass
 * carrier NAT. Consent is checked before requesting a cellular route.
 */
public class SOCMCellularTransport(context: Context, private val policy: SOCMMobileDataPolicy) {
    public interface Callback {
        public fun onConnected(socket: Socket)
        public fun onError(error: Throwable)
        public fun onConsentRequired()
    }

    private val app = context.applicationContext
    private val connectivity = app.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    private val executor: ExecutorService = Executors.newSingleThreadExecutor()
    private val closed = AtomicBoolean(false)
    @Volatile private var activeSocket: Socket? = null
    @Volatile private var networkCallback: ConnectivityManager.NetworkCallback? = null

    public fun connect(host: String, port: Int, callback: Callback) {
        require(host.isNotBlank() && port in 1..65535)
        when (policy.decision()) {
            SOCMMobileDataPolicy.Decision.DENY -> { callback.onError(SecurityException("Cellular use denied by user")); return }
            SOCMMobileDataPolicy.Decision.ASK -> { callback.onConsentRequired(); return }
            SOCMMobileDataPolicy.Decision.ALLOW -> Unit
        }
        if (closed.get()) { callback.onError(IllegalStateException("Transport is closed")); return }
        val request = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_CELLULAR)
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        val cb = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                executor.execute {
                    try {
                        if (closed.get()) return@execute
                        val socket = network.socketFactory.createSocket(host, port)
                        socket.tcpNoDelay = true
                        activeSocket = socket
                        callback.onConnected(socket)
                        runCatching { connectivity.unregisterNetworkCallback(this) }
                        networkCallback = null
                    } catch (t: Throwable) {
                        runCatching { connectivity.unregisterNetworkCallback(this) }
                        networkCallback = null
                        callback.onError(t)
                    }
                }
            }
            override fun onUnavailable() {
                networkCallback = null
                callback.onError(IllegalStateException("No cellular internet route is available"))
            }
            override fun onLost(network: Network) {
                runCatching { activeSocket?.close() }
                activeSocket = null
            }
        }
        networkCallback = cb
        try { connectivity.requestNetwork(request, cb, 15_000) }
        catch (t: Throwable) { networkCallback = null; callback.onError(t) }
    }

    public fun close() {
        if (!closed.compareAndSet(false, true)) return
        runCatching { networkCallback?.let { connectivity.unregisterNetworkCallback(it) } }
        networkCallback = null
        runCatching { activeSocket?.close() }
        activeSocket = null
        executor.shutdownNow()
    }
}
