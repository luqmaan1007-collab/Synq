package dev.synq.android

import java.util.UUID

/**
 * Pairwise encrypted offline text and small attachment transport.
 * Attachments/encoded frames are currently limited to one SOCM frame (60 KiB ciphertext cap).
 * Large-file chunking and multi-peer fanout are separate follow-up work.
 */
public class SOCMOfflineMessaging(
    private val transport: SOCMOfflineTransport,
    private val peerId: String,
    sessionKey: ByteArray
) : AutoCloseable {
    private val key = sessionKey.copyOf()
    public var onText: ((String, String) -> Unit)? = null
    public var onImage: ((String, ByteArray) -> Unit)? = null
    public var onFile: ((String, ByteArray) -> Unit)? = null
    public var onVideoFrame: ((String, ByteArray) -> Unit)? = null
    public var onError: ((Throwable) -> Unit)? = null
    private val subscription = transport.addFrameListener { frame ->
        if (frame.from != peerId) return@addFrameListener
        try {
            val clear = SynqSGN.openFrame(key, frame.callId, frame.payload)
            when (frame.type) {
                SOCMOfflineTransport.TYPE_TEXT -> onText?.invoke(frame.callId, String(clear, Charsets.UTF_8))
                SOCMOfflineTransport.TYPE_IMAGE -> onImage?.invoke(frame.callId, clear)
                SOCMOfflineTransport.TYPE_FILE -> onFile?.invoke(frame.callId, clear)
                SOCMOfflineTransport.TYPE_VIDEO -> onVideoFrame?.invoke(frame.callId, clear)
            }
        } catch (t: Throwable) { onError?.invoke(t) }
    }
    private fun send(type: Int, bytes: ByteArray, id: String = UUID.randomUUID().toString()) {
        require(key.size == 32)
        val sealed = SynqSGN.sealFrame(key, id, bytes)
        transport.send(type, peerId, id, sealed)
    }
    public fun sendText(text: String) {
        require(text.isNotBlank())
        send(SOCMOfflineTransport.TYPE_TEXT, text.toByteArray(Charsets.UTF_8))
    }
    public fun sendImage(bytes: ByteArray) { require(bytes.isNotEmpty()); send(SOCMOfflineTransport.TYPE_IMAGE, bytes) }
    public fun sendFile(bytes: ByteArray) { require(bytes.isNotEmpty()); send(SOCMOfflineTransport.TYPE_FILE, bytes) }
    /** Sends an already encoded video frame; camera capture/encoding is owned by the host app. */
    public fun sendVideoFrame(encodedFrame: ByteArray) { require(encodedFrame.isNotEmpty()); send(SOCMOfflineTransport.TYPE_VIDEO, encodedFrame) }
    override fun close() { subscription.close(); key.fill(0) }
}
