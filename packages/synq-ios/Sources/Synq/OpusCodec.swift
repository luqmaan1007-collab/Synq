import Foundation
import AVFoundation
import AudioToolbox

/// Opus 48 kHz mono codec using Apple's Core Audio Opus format support.
/// The application must SGN-encrypt every returned packet before ONX transport.
public final class SynqOpusCodec {
    private let pcmFormat = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 48_000, channels: 1, interleaved: true)!
    private let opusFormat: AVAudioFormat
    private var encoder: AVAudioConverter?
    private var decoder: AVAudioConverter?
    public var onEncoded: ((Data, UInt64) -> Void)?
    public var onDecoded: ((AVAudioPCMBuffer, UInt64) -> Void)?

    public init() throws {
        guard let format = AVAudioFormat(settings: [AVFormatIDKey: kAudioFormatOpus, AVSampleRateKey: 48_000, AVNumberOfChannelsKey: 1]) else { throw CodecError.opusUnavailable }
        opusFormat = format
        guard let enc = AVAudioConverter(from: pcmFormat, to: format), let dec = AVAudioConverter(from: format, to: pcmFormat) else { throw CodecError.converterUnavailable }
        encoder = enc; decoder = dec
    }

    /// Encodes one interleaved 48 kHz mono PCM16 frame (normally 20 ms / 960 samples).
    public func encodePCM16(_ data: Data, timestampUs: UInt64) throws {
        guard data.count > 0, data.count % 2 == 0, let pcm = AVAudioPCMBuffer(pcmFormat: pcmFormat, frameCapacity: AVAudioFrameCount(data.count / 2)), let channel = pcm.int16ChannelData else { throw CodecError.encodeFailed }
        pcm.frameLength = AVAudioFrameCount(data.count / 2)
        data.withUnsafeBytes { raw in if let src = raw.bindMemory(to: Int16.self).baseAddress { channel[0].update(from: src, count: data.count / 2) } }
        try encode(pcm, timestampUs: timestampUs)
    }

    /// Encodes 20 ms or longer PCM16 chunks. Feed a continuous timestamp in microseconds.
    public func encode(_ pcm: AVAudioPCMBuffer, timestampUs: UInt64) throws {
        guard let encoder else { throw CodecError.closed }
        let packetSize = max(1275, Int(opusFormat.streamDescription.pointee.mBytesPerPacket))
        let output = AVAudioCompressedBuffer(format: opusFormat, packetCapacity: 4, maximumPacketSize: UInt32(packetSize))
        var supplied = false; var conversionError: NSError?
        let status = encoder.convert(to: output, error: &conversionError) { _, inputStatus in
            if supplied { inputStatus.pointee = .noDataNow; return nil }
            supplied = true; inputStatus.pointee = .haveData; return pcm
        }
        if status == .error { throw conversionError ?? CodecError.encodeFailed }
        if output.byteLength > 0 { onEncoded?(Data(bytes: output.data, count: Int(output.byteLength)), timestampUs) }
    }

    public func decode(_ packet: Data, timestampUs: UInt64) throws {
        guard let decoder else { throw CodecError.closed }
        let input = AVAudioCompressedBuffer(format: opusFormat, packetCapacity: 1, maximumPacketSize: UInt32(max(packet.count, 1275)))
        packet.copyBytes(to: input.data.assumingMemoryBound(to: UInt8.self), count: packet.count)
        input.byteLength = UInt32(packet.count); input.packetCount = 1
        let capacity = AVAudioFrameCount(1920)
        guard let output = AVAudioPCMBuffer(pcmFormat: pcmFormat, frameCapacity: capacity) else { throw CodecError.decodeFailed }
        var supplied = false; var conversionError: NSError?
        let status = decoder.convert(to: output, error: &conversionError) { _, inputStatus in
            if supplied { inputStatus.pointee = .noDataNow; return nil }
            supplied = true; inputStatus.pointee = .haveData; return input
        }
        if status == .error { throw conversionError ?? CodecError.decodeFailed }
        if output.frameLength > 0 { onDecoded?(output, timestampUs) }
    }
    public func setBitrate(_ bitsPerSecond: Int) { encoder?.bitRate = min(64_000, max(12_000, bitsPerSecond)) }
    public func close() { encoder = nil; decoder = nil }
    private enum CodecError: Error { case opusUnavailable, converterUnavailable, encodeFailed, decodeFailed, closed }
}
