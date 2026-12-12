package dev.synq.android

/** Opus capture/playback engine. SGN encryption and fragmentation are owned by SynqCallSession. */
class SynqEncryptedSNC(context: android.content.Context, onOpusPacket: (ByteArray, Long) -> Unit,
                       onError: (Throwable) -> Unit = {}) {
    private lateinit var codec: SynqOpusCodec
    private val engine = SynqSNC(context) { pcm ->
        try { codec.encode(pcm, System.nanoTime() / 1000L) } catch (t: Throwable) { onError(t) }
    }
    init {
        codec = SynqOpusCodec(onEncoded = onOpusPacket, onDecoded = { pcm, _ -> engine.playFrame(pcm) })
    }
    fun start() { codec.start(); try { engine.start() } catch (t: Throwable) { codec.close(); throw t } }
    fun receiveOpus(packet: ByteArray, timestampUs: Long) = codec.decode(packet, timestampUs)
    fun setBitrate(bitsPerSecond: Int) = codec.setBitrate(bitsPerSecond)
    fun stop() { engine.stop(); codec.close() }
}
