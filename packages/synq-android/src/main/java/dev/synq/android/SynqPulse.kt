package dev.synq.android

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.CodingErrorAction

/** Synq Pulse v1 binary frame codec. Encrypt payload bytes before sending them. */
public object SynqPulse {
    public const val VERSION: Int = 1
    public const val TYPE_DATA: Int = 1
    public const val TYPE_ACK: Int = 2
    public const val TYPE_PING: Int = 3
    public const val TYPE_PONG: Int = 4
    public const val MAX_ID_BYTES: Int = 64
    public const val MAX_PAYLOAD_BYTES: Int = 1024 * 1024
    private const val HEADER_BYTES = 18
    private val MAGIC = byteArrayOf(0x53, 0x50, 0x55, 0x4c)

    public data class Frame(
        val type: Int,
        val sequence: Long,
        val from: String,
        val to: String,
        val payload: ByteArray,
        val flags: Int = 0
    )

    @JvmStatic
    public fun encode(frame: Frame): ByteArray {
        require(frame.type in TYPE_DATA..TYPE_PONG) { "Unknown Pulse frame type" }
        require(frame.flags == 0) { "Unsupported Pulse flags" }
        require(frame.sequence in 0..0xffffffffL) { "Invalid Pulse sequence" }
        val from = frame.from.toByteArray(Charsets.UTF_8)
        val to = frame.to.toByteArray(Charsets.UTF_8)
        require(from.isNotEmpty() && from.size <= MAX_ID_BYTES && to.isNotEmpty() && to.size <= MAX_ID_BYTES) { "Peer IDs must be 1..64 UTF-8 bytes" }
        require(frame.payload.size <= MAX_PAYLOAD_BYTES) { "Pulse payload exceeds 1 MiB" }
        return ByteBuffer.allocate(HEADER_BYTES + from.size + to.size + frame.payload.size)
            .order(ByteOrder.BIG_ENDIAN)
            .put(MAGIC).put(VERSION.toByte()).put(frame.type.toByte()).put(frame.flags.toByte()).put(0)
            .putInt(frame.sequence.toInt()).put(from.size.toByte()).put(to.size.toByte())
            .putInt(frame.payload.size).put(from).put(to).put(frame.payload).array()
    }

    @JvmStatic
    public fun decode(bytes: ByteArray): Frame {
        require(bytes.size >= HEADER_BYTES) { "Truncated Pulse frame" }
        require(bytes.copyOfRange(0, 4).contentEquals(MAGIC)) { "Invalid Pulse magic" }
        val b = ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN)
        b.position(4)
        val version = b.get().toInt() and 0xff
        require(version == VERSION) { "Unsupported Pulse version" }
        val type = b.get().toInt() and 0xff
        val flags = b.get().toInt() and 0xff
        val reserved = b.get().toInt() and 0xff
        require(type in TYPE_DATA..TYPE_PONG) { "Unknown Pulse frame type" }
        require(flags == 0 && reserved == 0) { "Unsupported Pulse flags or reserved bits" }
        val sequence = b.int.toLong() and 0xffffffffL
        val fromLength = b.get().toInt() and 0xff
        val toLength = b.get().toInt() and 0xff
        val payloadLength = b.int
        require(fromLength in 1..MAX_ID_BYTES && toLength in 1..MAX_ID_BYTES) { "Invalid Pulse peer ID lengths" }
        require(payloadLength in 0..MAX_PAYLOAD_BYTES) { "Invalid Pulse payload length" }
        require(bytes.size == HEADER_BYTES + fromLength + toLength + payloadLength) { "Pulse frame length mismatch" }
        val fromBytes = ByteArray(fromLength).also { b.get(it) }
        val toBytes = ByteArray(toLength).also { b.get(it) }
        val payload = ByteArray(payloadLength).also { b.get(it) }
        val utf8 = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
        val from = utf8.decode(ByteBuffer.wrap(fromBytes)).toString()
        val to = utf8.decode(ByteBuffer.wrap(toBytes)).toString()
        return Frame(type, sequence, from, to, payload, flags)
    }
}
