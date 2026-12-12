import UIKit
import AVFoundation
import CoreMedia
import CoreVideo

/// Ready-to-use remote video surface for decoded H.264 frames.
public final class SynqRemoteVideoView: UIView {
    public override class var layerClass: AnyClass { AVSampleBufferDisplayLayer.self }
    private var displayLayer: AVSampleBufferDisplayLayer { layer as! AVSampleBufferDisplayLayer }
    public override init(frame: CGRect) { super.init(frame: frame); displayLayer.videoGravity = .resizeAspect; backgroundColor = .black }
    required init?(coder: NSCoder) { super.init(coder: coder); displayLayer.videoGravity = .resizeAspect; backgroundColor = .black }
    public func display(_ image: CVPixelBuffer, timestampUs: Int64) {
        var description: CMVideoFormatDescription?
        guard CMVideoFormatDescriptionCreateForImageBuffer(allocator: kCFAllocatorDefault, imageBuffer: image, formatDescriptionOut: &description) == noErr, let description else { return }
        var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: 24), presentationTimeStamp: CMTime(value: timestampUs, timescale: 1_000_000), decodeTimeStamp: .invalid)
        var sample: CMSampleBuffer?
        guard CMSampleBufferCreateReadyWithImageBuffer(allocator: kCFAllocatorDefault, imageBuffer: image, formatDescription: description, sampleTiming: &timing, sampleBufferOut: &sample) == noErr, let sample else { return }
        DispatchQueue.main.async { if self.displayLayer.status == .failed { self.displayLayer.flush() }; self.displayLayer.enqueue(sample) }
    }
}
