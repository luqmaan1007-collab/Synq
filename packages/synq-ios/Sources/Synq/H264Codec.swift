import Foundation
import AVFoundation
import VideoToolbox
import CoreMedia
import CoreVideo

/// Low-latency H.264 encoder/decoder. Capture supplies CVPixelBuffers from AVCaptureSession.
/// Encoded access units must be SGN-encrypted and ODC-fragmented by the caller.
public final class SynqH264Codec {
    private var compression: VTCompressionSession?
    private var decompression: VTDecompressionSession?
    private var formatDescription: CMVideoFormatDescription?
    private var configuredSPS: Data?; private var configuredPPS: Data?
    private let width: Int32; private let height: Int32; private let fps: Int32
    public var onEncoded: ((Data, Int64, Bool) -> Void)?
    public var onEncodedUnit: ((Data, Data, Data, Int64, Bool) -> Void)?
    public var onDecoded: ((CVPixelBuffer, Int64) -> Void)?

    public init(width: Int32, height: Int32, bitrate: Int = 700_000, fps: Int = 24) throws {
        guard width >= 160, height >= 120, width % 2 == 0, height % 2 == 0 else { throw CodecError.invalidDimensions }
        self.width = width; self.height = height; self.fps = Int32(max(10, min(30, fps)))
        let callback: VTCompressionOutputCallback = { refcon, _, status, _, sample in
            guard status == noErr, let sample, let refcon, let block = CMSampleBufferGetDataBuffer(sample) else { return }
            let owner = Unmanaged<SynqH264Codec>.fromOpaque(refcon).takeUnretainedValue()
            var length = 0; var total = 0; var pointer: UnsafeMutablePointer<Int8>?
            guard CMBlockBufferGetDataPointer(block, atOffset: 0, lengthAtOffsetOut: &length, totalLengthOut: &total, dataPointerOut: &pointer) == kCMBlockBufferNoErr, let pointer else { return }
            let data = Data(bytes: pointer, count: total)
            let pts = CMSampleBufferGetPresentationTimeStamp(sample)
            let keyFrame = (CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[CFString: Any]])?.first?[kCMSampleAttachmentKey_NotSync] == nil
            owner.onEncoded?(data, Int64(CMTimeGetSeconds(pts) * 1_000_000), keyFrame)
            var sps = Data(), pps = Data()
            if let desc = CMSampleBufferGetFormatDescription(sample) {
                var ptr: UnsafePointer<UInt8>?, size = 0, count = 0
                if CMVideoFormatDescriptionGetH264ParameterSetAtIndex(desc, parameterSetIndex: 0, parameterSetPointerOut: &ptr, parameterSetSizeOut: &size, parameterSetCountOut: &count, nalUnitHeaderLengthOut: nil) == noErr, let ptr { sps = Data(bytes: ptr, count: size) }
                ptr = nil; size = 0
                if CMVideoFormatDescriptionGetH264ParameterSetAtIndex(desc, parameterSetIndex: 1, parameterSetPointerOut: &ptr, parameterSetSizeOut: &size, parameterSetCountOut: nil, nalUnitHeaderLengthOut: nil) == noErr, let ptr { pps = Data(bytes: ptr, count: size) }
            }
            owner.onEncodedUnit?(data, sps, pps, Int64(CMTimeGetSeconds(pts) * 1_000_000), keyFrame)
        }
        let status = VTCompressionSessionCreate(allocator: kCFAllocatorDefault, width: width, height: height, codecType: kCMVideoCodecType_H264, encoderSpecification: nil, imageBufferAttributes: nil, compressedDataAllocator: nil, outputCallback: callback, refcon: Unmanaged.passUnretained(self).toOpaque(), compressionSessionOut: &compression)
        guard status == noErr, let session = compression else { throw CodecError.encoderUnavailable }
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_RealTime, value: kCFBooleanTrue!)
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_AllowFrameReordering, value: kCFBooleanFalse!)
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_AverageBitRate, value: NSNumber(value: bitrate) as CFNumber)
        VTSessionSetProperty(session, key: kVTCompressionPropertyKey_ExpectedFrameRate, value: NSNumber(value: fps) as CFNumber)
        VTCompressionSessionPrepareToEncodeFrames(session)
    }

    public func setBitrate(_ bitsPerSecond: Int) { if let compression { VTSessionSetProperty(compression, key: kVTCompressionPropertyKey_AverageBitRate, value: NSNumber(value: min(1_800_000, max(120_000, bitsPerSecond))) as CFNumber) } }

    public func encode(_ pixelBuffer: CVPixelBuffer, timestampUs: Int64, forceKeyFrame: Bool = false) throws {
        guard let compression else { throw CodecError.closed }
        let pts = CMTime(value: timestampUs, timescale: 1_000_000)
        let duration = CMTime(value: 1, timescale: fps)
        let options = forceKeyFrame ? [kVTEncodeFrameOptionKey_ForceKeyFrame: true] as CFDictionary : nil
        let status = VTCompressionSessionEncodeFrame(compression, imageBuffer: pixelBuffer, presentationTimeStamp: pts, duration: duration, frameProperties: options, sourceFrameRefcon: nil, infoFlagsOut: nil)
        if status != noErr { throw CodecError.encodeFailed }
    }

    /// Configure decoding from SPS/PPS supplied by the H.264 keyframe's decoder configuration.
    public func configureDecoder(sps: Data, pps: Data) throws {
        if configuredSPS == sps, configuredPPS == pps, decompression != nil { return }
        if let decompression { VTDecompressionSessionInvalidate(decompression) }; decompression = nil
        var parameterSets: [UnsafePointer<UInt8>] = []
        var sizes: [Int] = []
        try sps.withUnsafeBytes { s in try pps.withUnsafeBytes { p in
            guard let sp = s.bindMemory(to: UInt8.self).baseAddress, let pp = p.bindMemory(to: UInt8.self).baseAddress else { throw CodecError.invalidParameterSets }
            parameterSets = [sp, pp]; sizes = [sps.count, pps.count]
            var desc: CMFormatDescription?
            let status = CMVideoFormatDescriptionCreateFromH264ParameterSets(allocator: kCFAllocatorDefault, parameterSetCount: 2, parameterSetPointers: parameterSets, parameterSetSizes: sizes, nalUnitHeaderLength: 4, formatDescriptionOut: &desc)
            guard status == noErr, let desc else { throw CodecError.invalidParameterSets }
            formatDescription = desc
        } }
        guard let formatDescription else { throw CodecError.invalidParameterSets }
        let callback = VTDecompressionOutputCallbackRecord(decompressionOutputCallback: { refcon, _, status, _, image, pts, _ in
            guard status == noErr, let image, let refcon else { return }
            let owner = Unmanaged<SynqH264Codec>.fromOpaque(refcon).takeUnretainedValue()
            owner.onDecoded?(image, Int64(CMTimeGetSeconds(pts) * 1_000_000))
        }, decompressionOutputRefCon: Unmanaged.passUnretained(self).toOpaque())
        let status = VTDecompressionSessionCreate(allocator: kCFAllocatorDefault, formatDescription: formatDescription, decoderSpecification: nil, imageBufferAttributes: nil, outputCallback: &callback, decompressionSessionOut: &decompression)
        guard status == noErr else { throw CodecError.decoderUnavailable }
        configuredSPS = sps; configuredPPS = pps
    }

    /// Accepts the AVCC access-unit bytes emitted by VideoToolbox after configureDecoder(sps:pps:).
    public func decodeAccessUnit(_ data: Data, timestampUs: Int64) throws {
        guard let formatDescription else { throw CodecError.decoderUnavailable }
        var block: CMBlockBuffer?
        var status = CMBlockBufferCreateWithMemoryBlock(allocator: kCFAllocatorDefault, memoryBlock: nil, blockLength: data.count, blockAllocator: kCFAllocatorDefault, customBlockSource: nil, offsetToData: 0, dataLength: data.count, flags: 0, blockBufferOut: &block)
        guard status == kCMBlockBufferNoErr, let block else { throw CodecError.decodeFailed }
        status = data.withUnsafeBytes { raw in CMBlockBufferReplaceDataBytes(with: raw.baseAddress!, blockBuffer: block, offsetIntoDestination: 0, dataLength: data.count) }
        guard status == kCMBlockBufferNoErr else { throw CodecError.decodeFailed }
        var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: fps), presentationTimeStamp: CMTime(value: timestampUs, timescale: 1_000_000), decodeTimeStamp: .invalid)
        var size = data.count; var sample: CMSampleBuffer?
        status = CMSampleBufferCreateReady(allocator: kCFAllocatorDefault, dataBuffer: block, formatDescription: formatDescription, sampleCount: 1, sampleTimingEntryCount: 1, sampleTimingArray: &timing, sampleSizeEntryCount: 1, sampleSizeArray: &size, sampleBufferOut: &sample)
        guard status == noErr, let sample else { throw CodecError.decodeFailed }
        try decode(sample)
    }

    public func decode(_ sample: CMSampleBuffer) throws {
        guard let decompression else { throw CodecError.decoderUnavailable }
        let status = VTDecompressionSessionDecodeFrame(decompression, sampleBuffer: sample, flags: [.enableAsynchronousDecompression], frameRefcon: nil, infoFlagsOut: nil)
        if status != noErr { throw CodecError.decodeFailed }
    }
    public func close() { if let compression { VTCompressionSessionCompleteFrames(compression, untilPresentationTimeStamp: .invalid); VTCompressionSessionInvalidate(compression) }; if let decompression { VTDecompressionSessionInvalidate(decompression) }; compression = nil; decompression = nil }
    private enum CodecError: Error { case invalidDimensions, encoderUnavailable, decoderUnavailable, invalidParameterSets, encodeFailed, decodeFailed, closed }
}
