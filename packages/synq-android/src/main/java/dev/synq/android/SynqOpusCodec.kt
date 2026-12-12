package dev.synq.android

import android.media.MediaCodec
import android.media.MediaFormat
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/** Opus 48 kHz mono codec. Encoded packets are passed to SGN before ONX/ODC transport. */
class SynqOpusCodec(
    private val onEncoded: (ByteArray, Long) -> Unit,
    private val onDecoded: (ByteArray, Long) -> Unit,
    private val bitrate: Int = 24000
) {
    private var encoder: MediaCodec? = null
    private var decoder: MediaCodec? = null
    private val active = AtomicBoolean(false)
    private var worker: Thread? = null
    private val info = MediaCodec.BufferInfo()

    fun start() {
        check(active.compareAndSet(false, true)) { "Opus codec already started" }
        try {
            val enc = MediaCodec.createEncoderByType("audio/opus")
            val ef = MediaFormat.createAudioFormat("audio/opus", 48000, 1)
            ef.setInteger(MediaFormat.KEY_BIT_RATE, bitrate.coerceIn(12000, 64000))
            ef.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 4096)
            enc.configure(ef, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE); enc.start(); encoder = enc
            val dec = MediaCodec.createDecoderByType("audio/opus")
            val df = MediaFormat.createAudioFormat("audio/opus", 48000, 1)
            df.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 4096)
            df.setByteBuffer("csd-0", ByteBuffer.wrap(opusHeadMono48k()))
            df.setInteger(MediaFormat.KEY_PCM_ENCODING, android.media.AudioFormat.ENCODING_PCM_16BIT)
            dec.configure(df, null, null, 0); dec.start(); decoder = dec
        } catch (e: Exception) { close(); throw IllegalStateException("Opus is not supported by this Android media codec", e) }
    }

    /** Input must be signed PCM16 little-endian, 48 kHz mono, preferably 20 ms (960 samples). */
    @Synchronized fun encode(pcm16: ByteArray, timestampUs: Long) {
        require(pcm16.isNotEmpty() && pcm16.size % 2 == 0)
        val codec = encoder ?: error("Opus encoder is not started")
        val index = codec.dequeueInputBuffer(0)
        if (index >= 0) { val input = codec.getInputBuffer(index)!!; input.clear(); require(pcm16.size <= input.remaining()); input.put(pcm16); codec.queueInputBuffer(index, 0, pcm16.size, timestampUs, 0) }
        drainEncoder(codec)
    }

    @Synchronized fun decode(opusPacket: ByteArray, timestampUs: Long) {
        require(opusPacket.isNotEmpty())
        val codec = decoder ?: error("Opus decoder is not started")
        val index = codec.dequeueInputBuffer(0)
        if (index >= 0) { val input = codec.getInputBuffer(index)!!; input.clear(); require(opusPacket.size <= input.remaining()); input.put(opusPacket); codec.queueInputBuffer(index, 0, opusPacket.size, timestampUs, 0) }
        drainDecoder(codec)
    }

    @Synchronized fun setBitrate(bitsPerSecond: Int) { runCatching { encoder?.setParameters(android.os.Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, bitsPerSecond.coerceIn(12000, 64000)) }) } }

    private fun opusHeadMono48k(): ByteArray = byteArrayOf(
        79,112,117,115,72,101,97,100, // OpusHead
        1, 1, 56, 1,                   // version, channels, pre-skip 312 (LE)
        0x80.toByte(),0xbb.toByte(),0,0, // input sample rate 48000 (LE)
        0,0, 0                         // output gain, mapping family
    )

    private fun drainEncoder(codec: MediaCodec) {
        while (true) { val i = codec.dequeueOutputBuffer(info, 0); if (i < 0) break
            val b = codec.getOutputBuffer(i); if (b != null && info.size > 0) { val out = ByteArray(info.size); b.position(info.offset); b.get(out); onEncoded(out, info.presentationTimeUs) }
            codec.releaseOutputBuffer(i, false)
        }
    }
    private fun drainDecoder(codec: MediaCodec) {
        while (true) { val i = codec.dequeueOutputBuffer(info, 0); if (i < 0) break
            val b = codec.getOutputBuffer(i); if (b != null && info.size > 0) { val out = ByteArray(info.size); b.position(info.offset); b.get(out); onDecoded(out, info.presentationTimeUs) }
            codec.releaseOutputBuffer(i, false)
        }
    }
    fun close() { active.set(false); try { encoder?.stop() } catch (_: Exception) {}; try { encoder?.release() } catch (_: Exception) {}; try { decoder?.stop() } catch (_: Exception) {}; try { decoder?.release() } catch (_: Exception) {}; encoder = null; decoder = null; worker?.join(300); worker = null }
}
