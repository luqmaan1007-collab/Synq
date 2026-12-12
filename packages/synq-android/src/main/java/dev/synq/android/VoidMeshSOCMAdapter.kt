package dev.synq.android

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.StandardCharsets
import java.util.UUID

/**
 * Adapts the native SOCM direct TCP peer link to VoidMesh byte frames.
 * SOCM supplies LAN discovery, peer approval and the socket; this adapter
 * only segments/reassembles bounded VoidMesh frames to fit SOCM records.
 */
class VoidMeshSOCMAdapter(
    private val transport: SOCMOfflineTransport,
    private val localPeerId: String,
    private val remotePeerId: String,
    private val transportCallId: String = UUID.randomUUID().toString()
) : AutoCloseable {
    var onBytes: ((ByteArray) -> Unit)? = null
    var onError: ((Throwable) -> Unit)? = null
    private data class Assembly(val total: Int, val count: Int, val chunks: Array<ByteArray?>, val createdAt: Long)
    private val lock = Any()
    private val assemblies = LinkedHashMap<String, Assembly>()
    private val listener = transport.addFrameListener { frame ->
        if (frame.type == SOCMOfflineTransport.TYPE_VOIDMESH && frame.from == remotePeerId && frame.to == localPeerId) {
            runCatching { accept(frame.payload) }.onFailure { onError?.invoke(it) }
        }
    }

    fun send(frame: ByteArray) {
        require(frame.size in 1..MAX_VOIDMESH_FRAME) { "VoidMesh frame exceeds the 2 MiB limit" }
        val id = UUID.randomUUID().toString()
        val count = (frame.size + CHUNK_BYTES - 1) / CHUNK_BYTES
        require(count in 1..MAX_CHUNKS)
        for (index in 0 until count) {
            val start = index * CHUNK_BYTES
            val end = minOf(frame.size, start + CHUNK_BYTES)
            val chunk = frame.copyOfRange(start, end)
            val record = ByteBuffer.allocate(HEADER_BYTES + chunk.size).order(ByteOrder.BIG_ENDIAN)
                .put(MAGIC).put(id.toByteArray(StandardCharsets.US_ASCII))
                .putInt(frame.size).putShort(count.toShort()).putShort(index.toShort()).put(chunk).array()
            transport.send(SOCMOfflineTransport.TYPE_VOIDMESH, remotePeerId, transportCallId, record)
        }
    }

    private fun accept(record: ByteArray) {
        require(record.size >= HEADER_BYTES && record.copyOfRange(0, 4).contentEquals(MAGIC)) { "Invalid VoidMesh transport fragment" }
        val b = ByteBuffer.wrap(record).order(ByteOrder.BIG_ENDIAN)
        b.position(4)
        val idBytes = ByteArray(36); b.get(idBytes)
        val id = String(idBytes, StandardCharsets.US_ASCII)
        val total = b.int
        val count = b.short.toInt() and 0xffff
        val index = b.short.toInt() and 0xffff
        require(total in 1..MAX_VOIDMESH_FRAME && count in 1..MAX_CHUNKS && index < count && record.size - HEADER_BYTES <= CHUNK_BYTES) { "Invalid VoidMesh fragment bounds" }
        val complete = synchronized(lock) {
            val now = System.currentTimeMillis()
            assemblies.entries.removeAll { now - it.value.createdAt > MAX_AGE_MS }
            if (!assemblies.containsKey(id) && assemblies.size >= MAX_ASSEMBLIES) assemblies.remove(assemblies.keys.first())
            val assembly = assemblies[id] ?: Assembly(total, count, arrayOfNulls(count), now).also { assemblies[id] = it }
            require(assembly.total == total && assembly.count == count) { "Inconsistent VoidMesh fragments" }
            assembly.chunks[index] = record.copyOfRange(HEADER_BYTES, record.size)
            if (assembly.chunks.all { it != null }) {
                val parts = assembly.chunks.map { it!! }
                require(parts.sumOf { it.size } == total) { "VoidMesh reassembled length mismatch" }
                val out = ByteArray(total); var offset = 0
                parts.forEach { it.copyInto(out, offset); offset += it.size }
                assemblies.remove(id)
                out
            } else null
        }
        if (complete != null) onBytes?.invoke(complete)
    }

    override fun close() {
        listener.close()
        synchronized(lock) { assemblies.clear() }
        onBytes = null
    }

    companion object {
        private val MAGIC = byteArrayOf(0x56, 0x4d, 0x46, 0x31) // VMF1
        private const val HEADER_BYTES = 48
        private const val CHUNK_BYTES = 48 * 1024
        private const val MAX_CHUNKS = 64
        private const val MAX_ASSEMBLIES = 8
        private const val MAX_AGE_MS = 10_000L
        private const val MAX_VOIDMESH_FRAME = 2 * 1024 * 1024 + 18 + 192
    }
}
