package dev.synq.android

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.LinkedHashMap

/** Shared Synq media fragment format. Every fragment is independently SGN sealed before ODC. */
internal object SynqMediaFragments {
    const val AUDIO = 1
    const val VIDEO = 2
    private const val HEADER = 18
    private const val MAX_PART = 1054 // 18-byte header + 1054 + 28-byte AES-GCM envelope = ODC's 1100-byte limit
    data class Unit(val stream: Int, val frameId: Int, val timestampUs: Long, val keyFrame: Boolean, val bytes: ByteArray)
    data class Part(val stream: Int, val frameId: Int, val index: Int, val count: Int, val timestampUs: Long, val keyFrame: Boolean, val bytes: ByteArray)

    fun split(stream: Int, frameId: Int, timestampUs: Long, keyFrame: Boolean, data: ByteArray): List<ByteArray> {
        require(stream == AUDIO || stream == VIDEO); require(data.isNotEmpty() && data.size <= 2 * 1024 * 1024)
        val count = (data.size + MAX_PART - 1) / MAX_PART
        return (0 until count).map { i ->
            val start = i * MAX_PART; val n = minOf(MAX_PART, data.size - start)
            ByteBuffer.allocate(HEADER + n).order(ByteOrder.BIG_ENDIAN)
                .put(byteArrayOf(83, 78, 77, 49)).put(stream.toByte()).put(if (keyFrame) 1 else 0)
                .putInt(frameId).putShort(i.toShort()).putShort(count.toShort()).putInt(timestampUs.toInt())
                .put(data, start, n).array()
        }
    }

    fun parse(bytes: ByteArray): Part? {
        if (bytes.size <= HEADER || !bytes.copyOfRange(0, 4).contentEquals(byteArrayOf(83,78,77,49))) return null
        val b = ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN); b.position(4)
        val stream = b.get().toInt() and 255; val flags = b.get().toInt() and 255; val id = b.int
        val index = b.short.toInt() and 65535; val count = b.short.toInt() and 65535; val ts = b.int.toLong() and 0xffffffffL
        if (stream !in AUDIO..VIDEO || count !in 1..2048 || index >= count || flags and 0xfe != 0) return null
        val payload = ByteArray(b.remaining()); b.get(payload)
        return Part(stream,id,index,count,ts,(flags and 1) != 0,payload)
    }
}

/** Bounded, expiring media reassembly. Never trusts peer-supplied allocation sizes. */
internal class SynqMediaReassembler {
    private data class Key(val stream: Int, val id: Int)
    private data class Entry(val timestamp: Long, val key: Boolean, val chunks: Array<ByteArray?>, var total: Int, val created: Long)
    private val entries = LinkedHashMap<Key, Entry>()
    @Synchronized fun add(part: SynqMediaFragments.Part): SynqMediaFragments.Unit? {
        val now = System.currentTimeMillis(); entries.entries.removeAll { now - it.value.created > 3000 }
        val key = Key(part.stream, part.frameId)
        val e = entries.getOrPut(key) { Entry(part.timestampUs, part.keyFrame, arrayOfNulls(part.count), 0, now) }
        if (e.chunks.size != part.count || e.timestamp != part.timestampUs || e.key != part.keyFrame) { entries.remove(key); return null }
        if (e.chunks[part.index] == null) { e.total += part.bytes.size; if (e.total > 2 * 1024 * 1024) { entries.remove(key); return null }; e.chunks[part.index] = part.bytes }
        if (e.chunks.any { it == null }) return null
        entries.remove(key)
        val out = ByteArray(e.total); var offset = 0
        e.chunks.forEach { val c = it!!; c.copyInto(out, offset); offset += c.size }
        return SynqMediaFragments.Unit(part.stream, part.frameId, part.timestampUs, part.keyFrame, out)
    }
}
