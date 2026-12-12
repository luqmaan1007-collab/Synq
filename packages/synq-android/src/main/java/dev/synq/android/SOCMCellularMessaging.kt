package dev.synq.android

import java.util.UUID

/** Encrypted text/image/file messaging over an established SOCM cellular peer connection. */
public class SOCMCellularMessaging(
    private val transport: SOCMCellularTransport,
    private val peerId: String
) : AutoCloseable {
    public var onText: ((String, String) -> Unit)? = null
    public var onImage: ((String, ByteArray) -> Unit)? = null
    public var onFile: ((String, ByteArray) -> Unit)? = null
    public var onVideoFrame: ((String, ByteArray) -> Unit)? = null
    public var onError: ((Throwable) -> Unit)? = null

    private val subscription = transport.addFrameListener { frame ->
        if (frame.from != peerId) return@addFrameListener
        try {
            when (frame.type) {
                SOCMCellularTransport.TYPE_TEXT ->
                    onText?.invoke(frame.id, String(frame.payload, Charsets.UTF_8))
                SOCMCellularTransport.TYPE_IMAGE -> onImage?.invoke(frame.id, frame.payload)
                SOCMCellularTransport.TYPE_FILE -> onFile?.invoke(frame.id, frame.payload)
                SOCMCellularTransport.TYPE_VIDEO -> onVideoFrame?.invoke(frame.id, frame.payload)
            }
        } catch (t: Throwable) { onError?.invoke(t) }
    }

    public fun sendText(text: String, messageId: String = UUID.randomUUID().toString()) {
        transport.sendText(peerId, messageId, text)
    }
    public fun sendImage(image: ByteArray, transferId: String = UUID.randomUUID().toString()) {
        transport.sendImage(peerId, transferId, image)
    }
    public fun sendFile(file: ByteArray, transferId: String = UUID.randomUUID().toString()) {
        transport.sendFile(peerId, transferId, file)
    }
    public fun sendVideoFrame(encodedFrame: ByteArray, frameId: String = UUID.randomUUID().toString()) {
        transport.sendVideoFrame(peerId, frameId, encodedFrame)
    }

    override fun close() { subscription.close() }
}
