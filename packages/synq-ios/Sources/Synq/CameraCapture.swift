import Foundation
import AVFoundation
import CoreVideo

/// Front-camera capture adapter with live preset and frame-duration adaptation.
public final class SynqCameraCapture: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    private let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "dev.synq.camera.capture")
    private var camera: AVCaptureDevice?
    private var output: AVCaptureVideoDataOutput?
    private var targetFrameRate = 24
    private var lastDeliveredPTS: CMTime = .invalid
    public var onFrame: ((CVPixelBuffer, Int64) -> Void)?
    public override init() { super.init() }

    public func start(width: Int = 640, height: Int = 480, fps: Int = 24) throws {
        guard let camera = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .front) ?? AVCaptureDevice.default(for: .video) else { throw CameraError.unavailable }
        self.camera = camera
        let input = try AVCaptureDeviceInput(device: camera)
        session.beginConfiguration()
        session.sessionPreset = Self.preset(width: width, height: height)
        guard session.canAddInput(input) else { session.commitConfiguration(); throw CameraError.configuration }
        session.addInput(input)
        let videoOutput = AVCaptureVideoDataOutput(); videoOutput.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange]
        videoOutput.alwaysDiscardsLateVideoFrames = true; videoOutput.setSampleBufferDelegate(self, queue: queue)
        guard session.canAddOutput(videoOutput) else { session.commitConfiguration(); throw CameraError.configuration }
        session.addOutput(videoOutput); output = videoOutput
        if let connection = videoOutput.connection(with: .video), connection.isVideoOrientationSupported { connection.videoOrientation = .portrait }
        session.commitConfiguration(); try setFrameRate(fps, width: width, height: height); session.startRunning()
    }

    /// Applies a new camera capture size and frame rate; callers must recreate the matching encoder.
    public func updateConfiguration(width: Int, height: Int, fps: Int) throws {
        guard session.isRunning else { return }
        session.stopRunning(); session.beginConfiguration()
        let preset = Self.preset(width: width, height: height)
        if session.canSetSessionPreset(preset) { session.sessionPreset = preset }
        session.commitConfiguration(); try setFrameRate(fps, width: width, height: height); session.startRunning()
    }
    private func setFrameRate(_ fps: Int, width: Int, height: Int) throws {
        guard let camera else { return }
        try camera.lockForConfiguration(); defer { camera.unlockForConfiguration() }
        let targetFPS = Double(max(10, min(30, fps))); targetFrameRate = Int(targetFPS); lastDeliveredPTS = .invalid
        if let selected = camera.formats.min(by: { a, b in
            func score(_ format: AVCaptureDevice.Format) -> Double {
                let size = CMVideoFormatDescriptionGetDimensions(format.formatDescription)
                let dimensionPenalty = Double(abs(Int(size.width) - width) + abs(Int(size.height) - height))
                let rates = format.videoSupportedFrameRateRanges
                let ratePenalty = rates.map { targetFPS < $0.minFrameRate ? $0.minFrameRate - targetFPS : (targetFPS > $0.maxFrameRate ? targetFPS - $0.maxFrameRate : 0) }.min() ?? 100
                return dimensionPenalty + ratePenalty * 1000
            }
            return score(a) < score(b)
        }) { camera.activeFormat = selected }
        let ranges = camera.activeFormat.videoSupportedFrameRateRanges
        let actualFPS = ranges.map { max($0.minFrameRate, min(targetFPS, $0.maxFrameRate)) }.min() ?? targetFPS
        let duration = CMTime(value: 1, timescale: CMTimeScale(max(10, Int(actualFPS))))
        camera.activeVideoMinFrameDuration = duration; camera.activeVideoMaxFrameDuration = duration
    }
    private static func preset(width: Int, height: Int) -> AVCaptureSession.Preset {
        if width >= 1280 || height >= 720 { return .hd1280x720 }
        if width >= 640 || height >= 480 { return .vga640x480 }
        return .low
    }
    public func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
        guard let image = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        let pts = CMSampleBufferGetPresentationTimeStamp(sampleBuffer)
        if lastDeliveredPTS.isValid && CMTimeGetSeconds(CMTimeSubtract(pts, lastDeliveredPTS)) < 1.0 / Double(targetFrameRate) { return }
        lastDeliveredPTS = pts
        onFrame?(image, Int64(CMTimeGetSeconds(pts) * 1_000_000))
    }
    public func stop() { if session.isRunning { session.stopRunning() } }
    private enum CameraError: Error { case unavailable, configuration }
}
