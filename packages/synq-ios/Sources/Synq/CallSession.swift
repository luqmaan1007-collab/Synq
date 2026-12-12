import Foundation
import AVFoundation
import CoreVideo
import CoreImage

/// Host-provided direct peer transport contract for an authenticated Synq call.
public protocol SynqCallTransport: AnyObject {
    var onEncryptedFrame: ((String, String, Data) -> Void)? { get set }
    var onMediaFeedback: ((String, UInt32, String, Int) -> Void)? { get set }
    var onSignal: ((String, Data) -> Void)? { get set }
    func start() throws
    func sendCallInvite(to: String, callID: UUID) async throws
    func sendCallAnswer(to: String, callID: UUID, accepted: Bool, videoEnabled: Bool) throws
    func sendHangup(to: String, callID: UUID) throws
    func sendEncryptedFrame(to: String, callID: String, encryptedFrame: Data)
    func sendMediaFeedback(to: String, callID: UUID, stream: String, firstMissing: UInt32, count: Int, action: String) async throws
    func stop()
}

/// Native iOS A/V call media pipeline. The host supplies the direct peer transport.
public final class SynqCallSession {
    public var onCallSignal: ((String, Data) -> Void)?
    private let transport: SynqCallTransport
    private let peerID: String
    private let callID: UUID
    private let key: Data
    private let videoEnabled: Bool
    private let remoteVideoView: SynqRemoteVideoView?
    private let reassembler = SynqMediaReassembler()
    private let frameLock = NSLock()
    private var audioFrameID: UInt32 = 1
    private var videoFrameID: UInt32 = 1
    private var audioJitter: SynqAdaptiveJitterBuffer<SynqMediaUnit>!
    private var videoJitter: SynqAdaptiveJitterBuffer<SynqMediaUnit>!
    private var playoutTimer: DispatchSourceTimer?
    private let bitrate = SynqAdaptiveBitrate()
    private var forceNextKeyFrame = false
    private var retransmitCache: [String: [Data]] = [:]
    private var audio: SynqEncryptedSNC!
    private var videoCodec: SynqH264Codec?
    private var camera: SynqCameraCapture?
    private var activeVideoWidth = 640
    private var activeVideoHeight = 480
    private var activeVideoFPS = 24
    private let videoScaleContext = CIContext(options: [.useSoftwareRenderer: false])
    private var transportStarted = false
    private var mediaStarted = false

    public init(transport: SynqCallTransport, peerID: String, callID: UUID = UUID(), sessionKey: Data,
                videoEnabled: Bool = false, remoteVideoView: SynqRemoteVideoView? = nil,
                onError: @escaping (Error) -> Void = { _ in }) throws {
        guard sessionKey.count == 32 else { throw CallError.invalidSessionKey }
        let profile = SynqDeviceCompatibility.inspect()
        guard profile.canVoice else { throw CallError.voiceCodecUnavailable }
        if videoEnabled && !profile.canVideo { throw CallError.videoCodecUnavailable }
        if videoEnabled && remoteVideoView == nil { throw CallError.remoteVideoViewRequired }
        self.peerID = peerID; self.callID = callID; self.key = sessionKey
        self.videoEnabled = videoEnabled; self.remoteVideoView = remoteVideoView
        self.audioJitter = SynqAdaptiveJitterBuffer(audio: true)
        self.videoJitter = SynqAdaptiveJitterBuffer(audio: false)
        self.transport = transport

        self.audio = try SynqEncryptedSNC(onOpusPacket: { [weak self] packet, timestamp in
            self?.sendUnit(stream: .audio, bytes: packet, timestampUs: timestamp, keyFrame: false)
        }, onError: onError)

        transport.onEncryptedFrame = { [weak self] from, incomingCall, encrypted in
            guard let self, from == peerID, incomingCall.caseInsensitiveCompare(callID.uuidString) == .orderedSame else { return }
            do {
                let clear = try SynqSGN.openFrame(key: sessionKey, callID: callID.uuidString, frame: encrypted)
                guard let unit = self.reassembler.add(clear) else { return }
                switch unit.stream {
                case .audio: _ = self.audioJitter.offer(sequence: unit.frameID, timestampMs: Double(unit.timestampUs) / 1000, value: unit)
                case .video: _ = self.videoJitter.offer(sequence: unit.frameID, timestampMs: Double(unit.timestampUs) / 1000, value: unit)
                }
            } catch { onError(error) }
        }

        if videoEnabled { try configureVideo(width: activeVideoWidth, height: activeVideoHeight, fps: activeVideoFPS, bitrate: 700_000, startCapture: false) }
        self.audioJitter.setOnLoss { [weak self] first, count in
            guard let self else { return }
            Task { try? await self.transport.sendMediaFeedback(to:self.peerID,callID:self.callID,stream:"audio",firstMissing:first,count:count,action:"nack") }
        }
        self.videoJitter.setOnLoss { [weak self] first, count in
            guard let self else { return }
            Task { try? await self.transport.sendMediaFeedback(to:self.peerID,callID:self.callID,stream:"video",firstMissing:first,count:count,action:"pli") }
        }
    }

    public func matchesFeedbackPeer(from: String, callID incomingCallID: UUID) -> Bool { from == peerID && incomingCallID == callID }

    private func configureVideo(width: Int, height: Int, fps: Int, bitrate: Int, startCapture: Bool) throws {
        let w = max(160, min(1280, width - width % 2)), h = max(120, min(720, height - height % 2)), rate = max(10, min(30, fps))
        camera?.stop(); videoCodec?.close()
        let codec = try SynqH264Codec(width: Int32(w), height: Int32(h), bitrate: bitrate, fps: rate)
        codec.onEncodedUnit = { [weak self] data, sps, pps, timestamp, keyFrame in
            guard let self else { return }
            var payload = Data([83, 78, 72, 67]); payload.appendBE(UInt16(w)); payload.appendBE(UInt16(h)); payload.appendBE(UInt16(sps.count)); payload.appendBE(UInt16(pps.count)); payload.append(sps); payload.append(pps); payload.append(data)
            self.sendUnit(stream: .video, bytes: payload, timestampUs: UInt64(max(0, timestamp)), keyFrame: keyFrame)
        }
        codec.onDecoded = { [weak remoteVideoView] image, timestamp in remoteVideoView?.display(image, timestampUs: timestamp) }
        self.videoCodec = codec
        let capture = SynqCameraCapture()
        capture.onFrame = { [weak self, weak codec] pixel, timestamp in
            guard let self, let codec else { return }; let force = self.forceNextKeyFrame; self.forceNextKeyFrame = false
            let image = CIImage(cvPixelBuffer: pixel)
            let sx = CGFloat(w) / CGFloat(CVPixelBufferGetWidth(pixel)), sy = CGFloat(h) / CGFloat(CVPixelBufferGetHeight(pixel))
            let scaled = image.transformed(by: CGAffineTransform(scaleX: sx, y: sy))
            var output: CVPixelBuffer?
            let attrs = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange, kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h, kCVPixelBufferIOSurfacePropertiesKey as String: [:]] as CFDictionary
            if CVPixelBufferCreate(kCFAllocatorDefault, w, h, kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange, attrs, &output) == kCVReturnSuccess, let output {
                self.videoScaleContext.render(scaled, to: output)
                try? codec.encode(output, timestampUs: timestamp, forceKeyFrame: force)
            }
        }
        self.camera = capture; activeVideoWidth = w; activeVideoHeight = h; activeVideoFPS = rate
        if startCapture { try capture.start(width: w, height: h, fps: rate) }
    }

    private func sendUnit(stream: SynqMediaStream, bytes: Data, timestampUs: UInt64, keyFrame: Bool) {
        frameLock.lock(); let id: UInt32; if stream == .audio { id = audioFrameID; audioFrameID &+= 1 } else { id = videoFrameID; videoFrameID &+= 1 }; frameLock.unlock()
        let sealedFrames = SynqMediaFragments.split(stream: stream, frameID: id, timestampUs: timestampUs, keyFrame: keyFrame, data: bytes).compactMap { try? SynqSGN.sealFrame(key: key, callID: callID.uuidString, plaintext: $0) }
        let streamID = stream == .audio ? "1" : "2"; let cacheKey = "\(streamID):\(id)"
        frameLock.lock(); retransmitCache[cacheKey] = sealedFrames; if retransmitCache.count > 64, let first = retransmitCache.keys.first { retransmitCache.removeValue(forKey:first) }; frameLock.unlock()
        sealedFrames.forEach { transport.sendEncryptedFrame(to: peerID, callID: callID.uuidString, encryptedFrame: $0) }
    }

    private func receiveVideo(_ unit: SynqMediaUnit) throws {
        guard let codec = videoCodec else { return }
        let data = unit.bytes
        if data.count >= 12, data.prefix(4) == Data([83,78,72,67]) {
            let width = Int(data[4]) << 8 | Int(data[5]); let height = Int(data[6]) << 8 | Int(data[7])
            let spsLength = Int(data[8]) << 8 | Int(data[9]); let ppsLength = Int(data[10]) << 8 | Int(data[11])
            let start = 12, ppsStart = start + spsLength, frameStart = ppsStart + ppsLength
            guard width >= 160, height >= 120 else { return }
            guard spsLength > 0, ppsLength > 0, frameStart < data.count else { return }
            try codec.configureDecoder(sps: data[start..<ppsStart], pps: data[ppsStart..<frameStart])
            try codec.decodeAccessUnit(Data(data[frameStart...]), timestampUs: Int64(unit.timestampUs))
        } else {
            try codec.decodeAccessUnit(data, timestampUs: Int64(unit.timestampUs))
        }
    }

    public func listen() throws {
        if transportStarted { return }
        transport.onMediaFeedback = { [weak self] stream, first, action, count in self?.handleMediaFeedback(stream: stream, frameID: first, action: action, count: count) }
        transport.onSignal = { [weak self] type, payload in self?.onCallSignal?(type, payload) }
        try transport.start()
        transportStarted = true
    }

    public func start(sendInvite: Bool = true) async throws {
        try listen()
        if sendInvite { try await transport.sendCallInvite(to: peerID, callID: callID) }
        if mediaStarted { return }
        let timer = DispatchSource.makeTimerSource(queue: DispatchQueue.global(qos: .userInteractive))
        timer.schedule(deadline: .now(), repeating: .milliseconds(5))
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            if let unit = self.audioJitter.pop() { try? self.audio.receiveOpus(unit.bytes, timestampUs: unit.timestampUs) }
            if let unit = self.videoJitter.pop() { try? self.receiveVideo(unit) }
        }
        self.playoutTimer = timer; timer.resume()
        do { try audio.start(); if videoEnabled { try camera?.start(width: activeVideoWidth, height: activeVideoHeight, fps: activeVideoFPS) }; mediaStarted = true }
        catch { stop(); throw error }
    }

    public func accept() async throws {
        try listen()
        try transport.sendCallAnswer(to: peerID, callID: callID, accepted: true, videoEnabled: videoEnabled)
        try await start(sendInvite: false)
    }
    public func reject() {
        try? listen()
        try? transport.sendCallAnswer(to: peerID, callID: callID, accepted: false, videoEnabled: videoEnabled)
        stop()
    }
    public func hangup() { try? transport.sendHangup(to: peerID, callID: callID); stop() }

    /// Invoke only after the host transport validates the peer and active call.
    public func handleMediaFeedback(stream: String, frameID: UInt32, action: String, count: Int = 1) {
        if action == "pli" && stream == "video" { forceNextKeyFrame = true; return }
        guard action == "nack", ["audio","video"].contains(stream), (1...64).contains(count) else { return }
        let prefix = stream == "audio" ? "1" : "2"
        frameLock.lock(); let cached = (0..<count).flatMap { retransmitCache["\(prefix):\(frameID &+ UInt32($0))"] ?? [] }; frameLock.unlock()
        cached.forEach { transport.sendEncryptedFrame(to: peerID, callID: callID.uuidString, encryptedFrame: $0) }
    }

    public func updateNetworkQuality(lossRate: Double, rttMs: Double, sendQueueMs: Double) -> SynqQosDecision {
        let decision = bitrate.update(lossRate: lossRate, rttMs: rttMs, queueMs: sendQueueMs)
        audio.setBitrate(decision.audioBitrate)
        if videoEnabled && (decision.width != activeVideoWidth || decision.height != activeVideoHeight || decision.fps != activeVideoFPS) {
            do { try configureVideo(width: decision.width, height: decision.height, fps: decision.fps, bitrate: decision.videoBitrate, startCapture: true) }
            catch { forceNextKeyFrame = true }
        } else { videoCodec?.setBitrate(decision.videoBitrate) }
        if decision.requestKeyFrame { forceNextKeyFrame = true }
        return decision
    }
    public func stop() { playoutTimer?.cancel(); playoutTimer = nil; mediaStarted = false; transportStarted = false; audioJitter.reset(); videoJitter.reset(); camera?.stop(); camera = nil; videoCodec?.close(); videoCodec = nil; audio.stop(); transport.stop() }
    private enum CallError: Error { case invalidSessionKey, remoteVideoViewRequired, voiceCodecUnavailable, videoCodecUnavailable }
}
private extension Data {
    mutating func appendBE<T: FixedWidthInteger>(_ value: T) { var v = value.bigEndian; Swift.withUnsafeBytes(of: &v) { append(contentsOf: $0) } }
}
