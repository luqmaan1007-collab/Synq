package dev.synq.android

import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlin.concurrent.thread

/** ODC/1 UDP voice transport. Payloads must be end-to-end encrypted by SGN. */
class SynqOnxVoice(
    private val host: String, private val port: Int, private val deviceId: String,
    private val token: String, private val onFrame: (String, String, ByteArray) -> Unit
) {
    private val running = AtomicBoolean(false)
    private val sequence = AtomicInteger(System.currentTimeMillis().toInt())
    private var socket: DatagramSocket? = null
    private var reader: Thread? = null
    private val key get() = token.toByteArray(Charsets.UTF_8)

    fun start() {
        require(deviceId.toByteArray(Charsets.UTF_8).size in 1..64 && key.size >= 16)
        if (!running.compareAndSet(false, true)) return
        val s = DatagramSocket(); socket = s
        send(ODC_REGISTER, "", ByteArray(16), ByteArray(0))
        reader = thread(name = "synq-onx-voice") {
            val buf = ByteArray(2048)
            while (running.get()) try {
                val p = DatagramPacket(buf, buf.size); s.receive(p)
                val frame = Odc.parse(p.data.copyOfRange(0, p.length), key)
                if (frame.type == ODC_VOICE && frame.to == deviceId) onFrame(frame.from, uuidString(frame.callId), frame.payload)
            } catch (_: Exception) { if (running.get()) continue }
        }
    }

    fun sendFrame(to: String, callId: String, encryptedFrame: ByteArray) {
        require(to.toByteArray(Charsets.UTF_8).size in 1..64 && encryptedFrame.size <= ODC_MAX_PAYLOAD)
        send(ODC_VOICE, to, uuidBytes(callId), encryptedFrame)
    }

    private fun send(type: Int, to: String, call: ByteArray, payload: ByteArray) {
        val data = Odc.encode(type, deviceId, to, sequence.getAndIncrement(), call, payload, key)
        val s = socket ?: return
        s.send(DatagramPacket(data, data.size, InetAddress.getByName(host), port))
    }

    fun close() { running.set(false); socket?.close(); socket = null; reader?.join(500); reader = null }

    private data class Frame(val type: Int, val from: String, val to: String, val callId: ByteArray, val payload: ByteArray)
    private object Odc {
        fun encode(type: Int, from: String, to: String, seq: Int, call: ByteArray, payload: ByteArray, key: ByteArray): ByteArray {
            val f = from.toByteArray(Charsets.UTF_8); val t = to.toByteArray(Charsets.UTF_8)
            require(type == ODC_REGISTER || type == ODC_VOICE); require(f.size in 1..64 && t.size <= 64 && call.size == 16 && payload.size <= ODC_MAX_PAYLOAD && key.size >= 16)
            val b = ByteBuffer.allocate(30 + f.size + t.size + payload.size + 32).order(ByteOrder.BIG_ENDIAN)
            b.put(byteArrayOf(79, 78, 88, 68)); b.put(1); b.put(type.toByte()); b.put(f.size.toByte()); b.put(t.size.toByte())
            b.putInt(seq); b.put(call); b.putShort(payload.size.toShort()); b.put(f); b.put(t); b.put(payload)
            val body = b.array().copyOf(b.position()); b.put(mac(body, key)); return b.array()
        }
        fun parse(bytes: ByteArray, key: ByteArray): Frame {
            require(bytes.size >= 62 && bytes.copyOfRange(0, 4).contentEquals(byteArrayOf(79,78,88,68)) && bytes[4].toInt() == 1)
            val b = ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN); b.position(6)
            val fl = b.get().toInt() and 255; val tl = b.get().toInt() and 255; b.int
            val call = ByteArray(16); b.get(call); val pl = b.short.toInt() and 65535
            require(fl in 1..64 && tl <= 64 && pl <= ODC_MAX_PAYLOAD && bytes.size == 30 + fl + tl + pl + 32)
            val bodyEnd = bytes.size - 32; require(constantTime(mac(bytes.copyOfRange(0, bodyEnd), key), bytes.copyOfRange(bodyEnd, bytes.size)))
            val from = ByteArray(fl); b.get(from); val to = ByteArray(tl); b.get(to); val payload = ByteArray(pl); b.get(payload)
            val type = bytes[5].toInt() and 255; require(type == ODC_REGISTER || type == ODC_VOICE)
            return Frame(type, String(from, Charsets.UTF_8), String(to, Charsets.UTF_8), call, payload)
        }
        private fun mac(data: ByteArray, key: ByteArray): ByteArray { val m = Mac.getInstance("HmacSHA256"); m.init(SecretKeySpec(key, "HmacSHA256")); return m.doFinal(data) }
        private fun constantTime(a: ByteArray, b: ByteArray): Boolean { if (a.size != b.size) return false; var d = 0; for (i in a.indices) d = d or (a[i].toInt() xor b[i].toInt()); return d == 0 }
    }
    private fun uuidBytes(value: String): ByteArray { val u = UUID.fromString(value); return ByteBuffer.allocate(16).putLong(u.mostSignificantBits).putLong(u.leastSignificantBits).array() }
    private fun uuidString(bytes: ByteArray): String { val b = ByteBuffer.wrap(bytes); return UUID(b.long, b.long).toString() }
    companion object { private const val ODC_REGISTER = 1; private const val ODC_VOICE = 2; private const val ODC_MAX_PAYLOAD = 1100 }
}
