import Foundation
import AVFoundation
import VideoToolbox
import AudioToolbox
import CoreMedia

/// Runtime codec/device capability probe. App must still request camera and microphone permission.
public struct SynqDeviceProfile {
    public let opusEncode: Bool; public let opusDecode: Bool
    public let h264Encode: Bool; public let h264Decode: Bool
    public let camera: Bool; public let microphone: Bool
    public var canVoice: Bool { opusEncode && opusDecode && microphone }
    public var canVideo: Bool { canVoice && h264Encode && h264Decode && camera }
}
public enum SynqDeviceCompatibility {
    public static func inspect() -> SynqDeviceProfile {
        let opus = AVAudioFormat(settings: [AVFormatIDKey: kAudioFormatOpus, AVSampleRateKey: 48_000, AVNumberOfChannelsKey: 1]) != nil
        let camera = !AVCaptureDevice.DiscoverySession(deviceTypes: [.builtInWideAngleCamera], mediaType: .video, position: .unspecified).devices.isEmpty
        let microphone = AVCaptureDevice.default(for: .audio) != nil
        let decode = VTIsHardwareDecodeSupported(kCMVideoCodecType_H264)
        // Encoder presence is checked by constructing a temporary VideoToolbox session by the codec itself.
        var probe: VTCompressionSession?
        let status = VTCompressionSessionCreate(allocator: kCFAllocatorDefault, width: 640, height: 360, codecType: kCMVideoCodecType_H264, encoderSpecification: nil, imageBufferAttributes: nil, compressedDataAllocator: nil, outputCallback: nil, refcon: nil, compressionSessionOut: &probe)
        let encode = status == noErr
        if let probe { VTCompressionSessionInvalidate(probe) }
        return SynqDeviceProfile(opusEncode: opus, opusDecode: opus, h264Encode: encode, h264Decode: decode, camera: camera, microphone: microphone)
    }
}
