import Foundation
import AVFoundation

/// Native 16 kHz mono PCM16 audio capture/playback engine.
public final class SynqSNC {
    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 48_000, channels: 1, interleaved: true)!
    private let onFrame: (Data) -> Void
    private let queue = DispatchQueue(label: "dev.synq.snc.capture")
    private let pendingLock = NSLock()
    private var pending = Data()
    private var converter: AVAudioConverter?
    private var active = false
    public init(onFrame: @escaping (Data) -> Void) { self.onFrame = onFrame }
    public func start() throws {
        guard !active else { return }
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth, .defaultToSpeaker])
        try session.setActive(true)
        let input = engine.inputNode
        let inputFormat = input.inputFormat(forBus: 0)
        guard let audioConverter = AVAudioConverter(from: inputFormat, to: format) else { throw SNCError.converterUnavailable }
        converter = audioConverter
        input.installTap(onBus: 0, bufferSize: 1024, format: inputFormat) { [weak self] buffer, _ in
            guard let self else { return }
            let capacity = AVAudioFrameCount(max(512, Int(Double(buffer.frameLength) * 16_000 / inputFormat.sampleRate) + 32))
            guard let output = AVAudioPCMBuffer(pcmFormat: self.format, frameCapacity: capacity) else { return }
            var supplied = false; var conversionError: NSError?
            let status = audioConverter.convert(to: output, error: &conversionError) { _, inputStatus in
                if supplied { inputStatus.pointee = .noDataNow; return nil }
                supplied = true; inputStatus.pointee = .haveData; return buffer
            }
            guard status != .error, output.frameLength > 0, let channel = output.int16ChannelData else { return }
            let bytes = Data(bytes: channel[0], count: Int(output.frameLength) * MemoryLayout<Int16>.size)
            self.pendingLock.lock(); self.pending.append(bytes)
            while self.pending.count >= 1920 {
                let frame = self.pending.prefix(1920); let packet = Data(frame); self.pending.removeFirst(1920)
                self.queue.async { self.onFrame(packet) }
            }
            self.pendingLock.unlock()
        }
        engine.attach(player); engine.connect(player, to: engine.mainMixerNode, format: format)
        try engine.start(); player.play(); active = true
    }
    public func playPCM16(_ data: Data) throws {
        guard active, data.count % 2 == 0 else { return }
        let frames = AVAudioFrameCount(data.count / 2)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames) else { return }
        buffer.frameLength = frames
        data.withUnsafeBytes { raw in if let src = raw.bindMemory(to: Int16.self).baseAddress, let dst = buffer.int16ChannelData?[0] { dst.update(from: src, count: Int(frames)) } }
        player.scheduleBuffer(buffer)
    }
    public func stop() {
        guard active else { return }; engine.inputNode.removeTap(onBus: 0); player.stop(); engine.stop()
        converter = nil; pendingLock.lock(); pending.removeAll(); pendingLock.unlock()
        try? AVAudioSession.sharedInstance().setActive(false); active = false
    }
    private enum SNCError: Error { case converterUnavailable }
}
