package dev.synq.android

import android.content.Context
import android.view.Surface
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService

/** Android end-to-end A/V call: ONX signalling, Opus/H.264, SGN per-fragment encryption and ODC relay. */
class SynqCallSession(
    private val context: Context, baseUrl: String, host: String, port: Int = 8089,
    private val deviceId: String, private val token: String, private val peerId: String,
    private val callId: String, sessionKey: ByteArray,
    private val videoEnabled: Boolean = false,
    private val remoteVideoSurface: Surface? = null,
    private val videoWidth: Int = 640, private val videoHeight: Int = 480,
    private val onError: (Throwable) -> Unit = {}
) {
    private val key = sessionKey.copyOf()
    private val messaging = SynqOnxMessaging(baseUrl, deviceId, token)
    private val voice = SynqOnxVoice(host, port, deviceId, token) { from, incomingCall, encrypted ->
        if (from != peerId || !incomingCall.equals(callId, ignoreCase = true)) return@SynqOnxVoice
        try {
            val plain = SynqSGN.openFrame(key, callId, encrypted)
            val part = SynqMediaFragments.parse(plain) ?: return@SynqOnxVoice
            val unit = reassembler.add(part) ?: return@SynqOnxVoice
            when (unit.stream) {
                SynqMediaFragments.AUDIO -> audioJitter.offer(unit.frameId.toLong() and 0xffffffffL, unit.timestampUs / 1000L, unit)
                SynqMediaFragments.VIDEO -> videoJitter.offer(unit.frameId.toLong() and 0xffffffffL, unit.timestampUs / 1000L, unit)
            }
        } catch (t: Throwable) { onError(t) }
    }
    private val reassembler = SynqMediaReassembler()
    private val audioFrameIds = AtomicInteger(1)
    private val videoFrameIds = AtomicInteger(1)
    private val audioJitter = SynqAdaptiveJitterBuffer<SynqMediaFragments.Unit>(true) { first, count -> Thread { runCatching { messaging.sendMediaFeedback(peerId, callId, "audio", first, count, "nack") } }.start() }
    private val videoJitter = SynqAdaptiveJitterBuffer<SynqMediaFragments.Unit>(false) { first, count -> Thread { runCatching { messaging.sendMediaFeedback(peerId, callId, "video", first, count, "pli") } }.start() }
    private val retransmitCache = LinkedHashMap<String, List<ByteArray>>()
    private var playout: ScheduledExecutorService? = null
    private val bitrate = SynqAdaptiveBitrate()
    private lateinit var audio: SynqEncryptedSNC
    private var videoCodec: SynqH264Codec? = null
    private var camera: SynqCameraCapture? = null
    private var activeVideoWidth = videoWidth
    private var activeVideoHeight = videoHeight
    private var activeVideoFps = 24
    private var maxVideoWidth = videoWidth
    private var maxVideoHeight = videoHeight

    init {
        require(key.size == 32)
        val deviceProfile = SynqDeviceCompatibility.inspect(context)
        maxVideoWidth = deviceProfile.maxVideoWidth.coerceAtLeast(160)
        maxVideoHeight = deviceProfile.maxVideoHeight.coerceAtLeast(120)
        require(deviceProfile.canVoice) { "This Android device lacks a supported Opus microphone/decoder configuration" }
        if (videoEnabled) require(deviceProfile.canVideo && videoWidth <= deviceProfile.maxVideoWidth && videoHeight <= deviceProfile.maxVideoHeight) { "This Android device cannot encode/decode the requested H.264 video size" }
        audio = SynqEncryptedSNC(context, { opus, ts -> sendUnit(SynqMediaFragments.AUDIO, opus, ts, false) }, onError)
        if (videoEnabled) {
            require(remoteVideoSurface != null) { "A remote video Surface is required when video is enabled" }
            videoCodec = SynqH264Codec(videoWidth, videoHeight,
                onEncoded = { bytes, ts, keyFrame -> sendUnit(SynqMediaFragments.VIDEO, bytes, ts, keyFrame) },
                onDecoded = { _, _, _, _ -> }, remoteSurface = remoteVideoSurface)
            camera = createCamera(videoWidth, videoHeight, activeVideoFps)
        }
    }

    private fun sendUnit(stream: Int, bytes: ByteArray, timestampUs: Long, keyFrame: Boolean) {
        val id = if (stream == SynqMediaFragments.AUDIO) audioFrameIds.getAndIncrement() else videoFrameIds.getAndIncrement()
        val sealedFrames = SynqMediaFragments.split(stream, id, timestampUs, keyFrame, bytes).map { fragment -> SynqSGN.sealFrame(key, callId, fragment) }
        synchronized(retransmitCache) { retransmitCache["$stream:$id"] = sealedFrames.map { it.copyOf() }; while (retransmitCache.size > 64) retransmitCache.remove(retransmitCache.keys.first()) }
        sealedFrames.forEach { voice.sendFrame(peerId, callId, it) }
    }

    private fun createCamera(width: Int, height: Int, fps: Int) = SynqCameraCapture(context, width, height, fps) { i420, ts ->
        try { videoCodec?.encodeYuv420(i420, ts) } catch (t: Throwable) { onError(t) }
    }

    fun matchesFeedbackPeer(from: String, incomingCallId: String): Boolean = from == peerId && incomingCallId.equals(callId, ignoreCase = true)

    fun start() {
        messaging.inviteCall(peerId, callId)
        voice.start()
        try {
            audio.start()
            playout = Executors.newSingleThreadScheduledExecutor().also { scheduler -> scheduler.scheduleAtFixedRate({
                try { audioJitter.pop()?.let { audio.receiveOpus(it.bytes, it.timestampUs) }; videoJitter.pop()?.let { videoCodec?.decodeH264(it.bytes, it.timestampUs, it.keyFrame) } } catch (t: Throwable) { onError(t) }
            }, 0, 5, java.util.concurrent.TimeUnit.MILLISECONDS) }
            if (videoEnabled) { videoCodec?.start(); camera?.start() }
        } catch (t: Throwable) { stop(); throw t }
    }

    /** Called by the app's ONX poll handler for a validated media-feedback envelope. */
    fun handleMediaFeedback(stream: String, frameId: Long, action: String, count: Int = 1) {
        if (stream !in setOf("audio", "video")) return
        if (action == "pli" && stream == "video") { videoCodec?.requestKeyFrame(); return }
        if (action != "nack" || count !in 1..64) return
        val code = if (stream == "audio") SynqMediaFragments.AUDIO else SynqMediaFragments.VIDEO
        val frames = (0 until count).flatMap { offset -> synchronized(retransmitCache) { retransmitCache["$code:${(frameId + offset).toInt()}"]?.map { it.copyOf() } ?: emptyList() } }
        frames.forEach { voice.sendFrame(peerId, callId, it) }
    }

    /** Feed measured path statistics (loss 0..1, RTT/queue in ms) to adapt encoder rates. */
    fun updateNetworkQuality(lossRate: Double, rttMs: Double, sendQueueMs: Double): SynqQosDecision {
        val d = bitrate.update(lossRate, rttMs, sendQueueMs)
        audio.setBitrate(d.audioBitrate); videoCodec?.setBitrate(d.videoBitrate)
        if (videoEnabled && (d.width != activeVideoWidth || d.height != activeVideoHeight || d.fps != activeVideoFps)) {
            applyVideoConfiguration(d.width, d.height, d.fps, d.videoBitrate)
        }
        if (d.requestKeyFrame) videoCodec?.requestKeyFrame()
        return d
    }

    @Synchronized private fun applyVideoConfiguration(width: Int, height: Int, fps: Int, targetBitrate: Int) {
        val safeWidth = width.coerceIn(160, minOf(1280, maxVideoWidth)).let { it - it % 2 }
        val safeHeight = height.coerceIn(120, minOf(720, maxVideoHeight)).let { it - it % 2 }
        runCatching {
            camera?.stop(); videoCodec?.close()
            val codec = SynqH264Codec(safeWidth, safeHeight, onEncoded = { bytes, ts, key -> sendUnit(SynqMediaFragments.VIDEO, bytes, ts, key) }, onDecoded = { _,_,_,_ -> }, bitrate = targetBitrate, fps = fps.coerceIn(10,30), remoteSurface = remoteVideoSurface)
            codec.start(); videoCodec = codec
            val nextCamera = createCamera(safeWidth, safeHeight, fps.coerceIn(10,30)); camera = nextCamera; nextCamera.start()
            activeVideoWidth=safeWidth; activeVideoHeight=safeHeight; activeVideoFps=fps.coerceIn(10,30)
        }.onFailure(onError)
    }

    fun stop() {
        playout?.shutdownNow(); playout = null; audioJitter.reset(); videoJitter.reset()
        camera?.stop(); camera = null; synchronized(retransmitCache) { retransmitCache.clear() }
        videoCodec?.close(); videoCodec = null
        audio.stop(); voice.close(); key.fill(0)
    }
}
