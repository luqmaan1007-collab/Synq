package dev.synq.android

import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.util.concurrent.atomic.AtomicLong

/** Concrete SynqCallTransport over the SOCM-backed VoidMesh byte adapter. */
class VoidMeshSOCMCallTransport(
    private val adapter: VoidMeshSOCMAdapter,
    private val localPeerId: String,
    private val remotePeerId: String,
    private val callId: String,
    sessionKey: ByteArray
) : SynqCallTransport {
    private val key = sessionKey.copyOf()
    private val sequence = AtomicLong(1)
    private val receivedSequences = LinkedHashSet<Long>()
    init { require(key.size == 32) { "VoidMesh call transport requires a 32-byte SGN key" } }
    var onSignal: ((type: String, payload: ByteArray) -> Unit)? = null
    private var mediaFeedbackHandler: ((String, Long, String, Int) -> Unit)? = null
    private var encryptedFrameHandler: ((String, String, ByteArray) -> Unit)? = null

    override fun setMediaFeedbackHandler(handler: ((String, Long, String, Int) -> Unit)?) { mediaFeedbackHandler = handler }
    override fun setCallSignalHandler(handler: ((String, ByteArray) -> Unit)?) { onSignal = handler }

    override fun start(onEncryptedFrame: (from: String, callId: String, frame: ByteArray) -> Unit) {
        encryptedFrameHandler = onEncryptedFrame
        adapter.onBytes = { bytes ->
            try {
                val frame = VoidMeshFrameCodec.decode(bytes)
                if (frame.sender == remotePeerId && frame.recipient == localPeerId && rememberSequence(frame.sequence)) {
                    when (frame.type) {
                        "media" -> {
                            if (frame.payload.size >= 4 && frame.payload.copyOfRange(0, 4).contentEquals(QOS_MAGIC)) {
                                val clear = SynqSGN.openFrame(key, callId, frame.payload.copyOfRange(4, frame.payload.size))
                                val value = JSONObject(String(clear, StandardCharsets.UTF_8))
                                if (value.optString("callId") == callId) mediaFeedbackHandler?.invoke(value.getString("stream"), value.getLong("firstMissing"), value.getString("action"), value.optInt("count", 1))
                            } else encryptedFrameHandler?.invoke(frame.sender, callId, frame.payload)
                        }
                        "call-offer", "call-answer", "hangup" -> onSignal?.invoke(frame.type, SynqSGN.openFrame(key, callId, frame.payload))
                    }
                }
            } catch (t: Throwable) { adapter.onError?.invoke(t) }
        }
    }

    override fun sendCallInvite(peerId: String, callId: String) {
        require(peerId == remotePeerId && callId == this.callId)
        val clear = JSONObject().put("callId", callId).put("video", true).toString().toByteArray(StandardCharsets.UTF_8)
        send("call-offer", SynqSGN.sealFrame(key, callId, clear))
    }
    override fun sendEncryptedFrame(peerId: String, callId: String, frame: ByteArray) {
        if (peerId == remotePeerId && callId == this.callId) send("media", frame)
    }
    override fun sendMediaFeedback(peerId: String, callId: String, stream: String, firstMissing: Long, count: Int, action: String) {
        require(peerId == remotePeerId && callId == this.callId && stream in setOf("audio", "video") && count in 1..64 && action in setOf("nack", "pli"))
        val json = JSONObject().put("callId", callId).put("stream", stream).put("firstMissing", firstMissing).put("count", count).put("action", action).toString().toByteArray(StandardCharsets.UTF_8)
        send("media", QOS_MAGIC + SynqSGN.sealFrame(key, callId, json))
    }
    override fun sendCallAnswer(peerId: String, callId: String, accepted: Boolean, videoEnabled: Boolean) {
        require(peerId == remotePeerId && callId == this.callId)
        val clear = JSONObject().put("callId", callId).put("accepted", accepted).put("video", videoEnabled).toString().toByteArray(StandardCharsets.UTF_8)
        send("call-answer", SynqSGN.sealFrame(key, callId, clear))
    }
    override fun sendHangup(peerId: String, callId: String) {
        require(peerId == remotePeerId && callId == this.callId)
        val clear = JSONObject().put("callId", callId).toString().toByteArray(StandardCharsets.UTF_8)
        send("hangup", SynqSGN.sealFrame(key, callId, clear))
    }
    override fun close() { adapter.close(); encryptedFrameHandler = null; mediaFeedbackHandler = null; onSignal = null; key.fill(0) }
    private fun rememberSequence(value: Long): Boolean = synchronized(receivedSequences) { if (!receivedSequences.add(value)) return@synchronized false; while (receivedSequences.size > 4096) receivedSequences.remove(receivedSequences.first()); true }
    private fun send(type: String, payload: ByteArray) {
        val frame = VoidMeshFrameCodec.encode(VoidMeshFrame(type, sequence.getAndIncrement() and 0xffffffffL, localPeerId, remotePeerId, payload))
        adapter.send(frame)
    }
    companion object { private val QOS_MAGIC = byteArrayOf(0x51, 0x4f, 0x53, 0x31) }
}
