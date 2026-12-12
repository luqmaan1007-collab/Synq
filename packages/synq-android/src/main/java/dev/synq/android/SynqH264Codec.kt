package dev.synq.android

import android.media.MediaCodec
import android.media.MediaFormat
import java.nio.ByteBuffer
import android.view.Surface

/** H.264/AVC low-latency codec. CameraX/Camera2 supplies I420/NV12 frames to encodeYuv420(). */
class SynqH264Codec(
    private val width: Int, private val height: Int,
    private val onEncoded: (ByteArray, Long, Boolean) -> Unit,
    private val onDecoded: (ByteArray, Int, Int, Long) -> Unit,
    private val bitrate: Int = 700_000,
    private val fps: Int = 24,
    private val remoteSurface: Surface? = null
) {
    private var encoder: MediaCodec? = null; private var decoder: MediaCodec? = null
    private var sps: ByteArray? = null; private var pps: ByteArray? = null
    private var decoderSps: ByteArray? = null; private var decoderPps: ByteArray? = null
    private val info = MediaCodec.BufferInfo()
    fun start() {
        require(width in 160..1920 && height in 120..1080 && width % 2 == 0 && height % 2 == 0)
        try {
            val e = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
            val ef = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height)
            ef.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfoCompat.COLOR_YUV420_FLEXIBLE)
            ef.setInteger(MediaFormat.KEY_BIT_RATE, bitrate); ef.setInteger(MediaFormat.KEY_FRAME_RATE, fps); ef.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2)
            e.configure(ef, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE); e.start(); encoder = e

        } catch (e: Exception) { close(); throw IllegalStateException("H.264 is not supported on this device", e) }
    }
    /** I420 input. Presentation timestamps must be monotonic microseconds. */
    @Synchronized fun encodeYuv420(i420: ByteArray, timestampUs: Long, keyFrame: Boolean = false) {
        require(i420.size == width * height * 3 / 2)
        val c = encoder ?: error("H.264 encoder not started"); val i = c.dequeueInputBuffer(0); if (i >= 0) {
            val b = c.getInputBuffer(i)!!; b.clear(); b.put(i420)
            c.queueInputBuffer(i, 0, i420.size, timestampUs, if (keyFrame) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0)
        }
        while (true) { val o = c.dequeueOutputBuffer(info, 0)
            if (o == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                val fmt = c.outputFormat; sps = fmt.getByteBuffer("csd-0")?.let { bb -> ByteArray(bb.remaining()).also { bb.get(it) }.stripStartCode() }; pps = fmt.getByteBuffer("csd-1")?.let { bb -> ByteArray(bb.remaining()).also { bb.get(it) }.stripStartCode() }; continue
            }
            if (o < 0) break; val b = c.getOutputBuffer(o)
            if (b != null && info.size > 0) {
                val rawAccess = ByteArray(info.size); b.position(info.offset); b.get(rawAccess); val access = rawAccess.annexBToAvcc(); val key = info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0
                val a = sps; val p = pps
                if (a != null && p != null && a.isNotEmpty() && p.isNotEmpty()) {
                    val packet = ByteBuffer.allocate(12 + a.size + p.size + access.size).order(java.nio.ByteOrder.BIG_ENDIAN).put(byteArrayOf(83,78,72,67)).putShort(width.toShort()).putShort(height.toShort()).putShort(a.size.toShort()).putShort(p.size.toShort()).put(a).put(p).put(access).array()
                    onEncoded(packet, info.presentationTimeUs, key)
                }
            }; c.releaseOutputBuffer(o, false)
        }
    }
    @Synchronized fun decodeH264(accessUnit: ByteArray, timestampUs: Long, keyFrame: Boolean = false) {
        var payload = accessUnit
        if (accessUnit.size >= 12 && accessUnit.copyOfRange(0,4).contentEquals(byteArrayOf(83,78,72,67))) {
            val b = ByteBuffer.wrap(accessUnit).order(java.nio.ByteOrder.BIG_ENDIAN); b.position(4)
            val remoteW = b.short.toInt() and 65535; val remoteH = b.short.toInt() and 65535
            val sl = b.short.toInt() and 65535; val pl = b.short.toInt() and 65535
            require(remoteW in 160..1920 && remoteH in 120..1080 && sl > 0 && pl > 0 && 12 + sl + pl < accessUnit.size)
            val a = ByteArray(sl); b.get(a); val p = ByteArray(pl); b.get(p); payload = ByteArray(b.remaining()); b.get(payload); payload = payload.avccToAnnexB()
            if (!a.contentEquals(decoderSps) || !p.contentEquals(decoderPps)) {
                try { decoder?.stop() } catch (_: Exception) {}; try { decoder?.release() } catch (_: Exception) {}
                val d = MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
                val df = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, remoteW, remoteH)
                df.setByteBuffer("csd-0", ByteBuffer.wrap(a)); df.setByteBuffer("csd-1", ByteBuffer.wrap(p))
                d.configure(df, remoteSurface, null, 0); d.start(); decoder = d; decoderSps = a; decoderPps = p
            }
        }
        val c = decoder ?: return
        val i = c.dequeueInputBuffer(0); if (i >= 0) { val b = c.getInputBuffer(i)!!; b.clear(); if (payload.size > b.remaining()) return; b.put(payload); c.queueInputBuffer(i, 0, payload.size, timestampUs, if (keyFrame) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0) }
        while (true) { val o = c.dequeueOutputBuffer(info, 0); if (o < 0) break; val b = c.getOutputBuffer(o)
            if (remoteSurface != null) c.releaseOutputBuffer(o, true) else { if (b != null && info.size > 0) { val bytes = ByteArray(info.size); b.position(info.offset); b.get(bytes); onDecoded(bytes, width, height, info.presentationTimeUs) }; c.releaseOutputBuffer(o, false) }
        }
    }
    @Synchronized fun setBitrate(bitsPerSecond: Int) { runCatching { encoder?.setParameters(android.os.Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, bitsPerSecond.coerceIn(120_000, 1_800_000)) }) } }
    @Synchronized fun requestKeyFrame() { runCatching { encoder?.setParameters(android.os.Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0) }) } }
    fun close() { try { encoder?.stop() } catch (_: Exception) {}; try { encoder?.release() } catch (_: Exception) {}; try { decoder?.stop() } catch (_: Exception) {}; try { decoder?.release() } catch (_: Exception) {}; encoder = null; decoder = null }
    private object MediaCodecInfoCompat { const val COLOR_YUV420_FLEXIBLE = 0x7F420888 }
}

private fun ByteArray.stripStartCode(): ByteArray = when {
    size >= 4 && this[0] == 0.toByte() && this[1] == 0.toByte() && this[2] == 0.toByte() && this[3] == 1.toByte() -> copyOfRange(4, size)
    size >= 3 && this[0] == 0.toByte() && this[1] == 0.toByte() && this[2] == 1.toByte() -> copyOfRange(3, size)
    else -> this
}

private fun ByteArray.annexBToAvcc(): ByteArray {
    val starts = mutableListOf<Int>(); var i = 0
    while (i + 3 < size) {
        if (this[i] == 0.toByte() && this[i+1] == 0.toByte() && this[i+2] == 1.toByte()) { starts += i; i += 3 }
        else if (i + 4 <= size && this[i] == 0.toByte() && this[i+1] == 0.toByte() && this[i+2] == 0.toByte() && this[i+3] == 1.toByte()) { starts += i; i += 4 }
        else i++
    }
    if (starts.isEmpty()) return this
    val nals = starts.mapIndexed { index, start -> val prefix = if (this[start+2] == 1.toByte()) 3 else 4; copyOfRange(start + prefix, starts.getOrNull(index+1) ?: size) }.filter { it.isNotEmpty() }
    val total = nals.sumOf { 4 + it.size }; val out = ByteBuffer.allocate(total).order(java.nio.ByteOrder.BIG_ENDIAN)
    nals.forEach { out.putInt(it.size); out.put(it) }; return out.array()
}

private fun ByteArray.avccToAnnexB(): ByteArray {
    if (size >= 4 && this[0] == 0.toByte() && this[1] == 0.toByte() && (this[2] == 1.toByte() || (this[2] == 0.toByte() && this[3] == 1.toByte()))) return this
    val out = java.io.ByteArrayOutputStream(); var offset = 0
    while (offset + 4 <= size) {
        val n = ((this[offset].toInt() and 255) shl 24) or ((this[offset+1].toInt() and 255) shl 16) or ((this[offset+2].toInt() and 255) shl 8) or (this[offset+3].toInt() and 255)
        offset += 4; if (n <= 0 || offset + n > size) return this
        out.write(byteArrayOf(0,0,0,1)); out.write(this, offset, n); offset += n
    }
    return if (offset == size && out.size() > 0) out.toByteArray() else this
}
