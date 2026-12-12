package dev.synq.android

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.CodingErrorAction
import java.nio.charset.StandardCharsets

data class VoidMeshFrame(val type: String, val sequence: Long, val sender: String, val recipient: String, val payload: ByteArray)

object VoidMeshFrameCodec {
    const val MAX_PAYLOAD = 2 * 1024 * 1024
    private const val HEADER = 18
    private val magic = byteArrayOf(0x56, 0x4d, 0x53, 0x48)
    private val typeIds = mapOf("hello" to 1, "message" to 2, "ack" to 3, "call-offer" to 4, "call-answer" to 5, "hangup" to 6, "media" to 7)
    private val idTypes = typeIds.entries.associate { it.value to it.key }

    fun encode(frame: VoidMeshFrame): ByteArray {
        require(frame.sequence in 0..0xffffffffL) { "Invalid VoidMesh sequence" }
        val sender = frame.sender.toByteArray(StandardCharsets.UTF_8)
        val recipient = frame.recipient.toByteArray(StandardCharsets.UTF_8)
        require(sender.isNotEmpty() && sender.size <= 96 && recipient.isNotEmpty() && recipient.size <= 96)
        require(frame.payload.size <= MAX_PAYLOAD) { "VoidMesh payload exceeds 2 MiB" }
        val type = typeIds[frame.type] ?: throw IllegalArgumentException("Unknown VoidMesh frame type")
        return ByteBuffer.allocate(HEADER + sender.size + recipient.size + frame.payload.size).order(ByteOrder.BIG_ENDIAN)
            .put(magic).put(1).put(type.toByte()).putInt(frame.sequence.toInt())
            .putShort(sender.size.toShort()).putShort(recipient.size.toShort()).putInt(frame.payload.size)
            .put(sender).put(recipient).put(frame.payload).array()
    }

    fun decode(bytes: ByteArray): VoidMeshFrame {
        require(bytes.size >= HEADER + 2) { "Truncated VoidMesh frame" }
        require(bytes.copyOfRange(0, 4).contentEquals(magic)) { "Invalid VoidMesh magic" }
        val b = ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN); b.position(4)
        require((b.get().toInt() and 255) == 1) { "Unsupported VoidMesh version" }
        val type = idTypes[b.get().toInt() and 255] ?: throw IllegalArgumentException("Unknown VoidMesh frame type")
        val sequence = b.int.toLong() and 0xffffffffL
        val senderLength = b.short.toInt() and 0xffff
        val recipientLength = b.short.toInt() and 0xffff
        val payloadLength = b.int
        require(senderLength in 1..96 && recipientLength in 1..96 && payloadLength in 0..MAX_PAYLOAD)
        require(bytes.size == HEADER + senderLength + recipientLength + payloadLength) { "VoidMesh frame length mismatch" }
        val decoder = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
        val senderBytes = ByteArray(senderLength); b.get(senderBytes)
        val recipientBytes = ByteArray(recipientLength); b.get(recipientBytes)
        val payload = ByteArray(payloadLength); b.get(payload)
        return VoidMeshFrame(type, sequence, decoder.decode(ByteBuffer.wrap(senderBytes)).toString(), decoder.decode(ByteBuffer.wrap(recipientBytes)).toString(), payload)
    }
}
