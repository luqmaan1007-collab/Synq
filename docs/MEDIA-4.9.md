# Synq 4.9 native media-session integration

## Shared media wire

Android, iOS and web now use the same `SNM1` fragment envelope: stream id, key-frame flag, frame id, fragment index/count, 32-bit media timestamp and payload. Every fragment is SGN AES-256-GCM sealed before ODC/1. With 1,054 media bytes plus the 18-byte fragment header and 28-byte AES-GCM envelope, the encrypted payload is exactly within ODC's 1,100-byte maximum.

H.264 access units use the `SNHC` configuration envelope: 12-byte header with width/height and SPS/PPS lengths, SPS/PPS bytes, then AVCC access-unit bytes. Native iOS VideoToolbox, Android MediaCodec and browser WebCodecs configure their decoders from the same parameter sets. Remote iOS video is displayed by `SynqRemoteVideoView`; Android renders to the caller-provided `Surface`; web renders to a canvas.

## Native call wiring

- Android `SynqCallSession` now connects 48 kHz/20 ms microphone capture to Opus `MediaCodec`, SGN fragment encryption, ODC voice relay, Opus decoding and speaker playback. Optional video connects Camera2 capture, H.264 `MediaCodec`, encrypted fragmentation, remote H.264 decoding and an Android `Surface`.
- iOS `SynqCallSession` now connects 48 kHz/20 ms microphone capture to Core Audio Opus, SGN fragment encryption, ODC voice relay, Opus decoding and speaker playback. Optional video connects AVCaptureSession, VideoToolbox H.264, encrypted fragmentation, remote decoding and `SynqRemoteVideoView`.
- Web uses WebCodecs runtime capability checks, getUserMedia, shared `SNM1` fragments, the authenticated ONX WebSocket gateway and canvas rendering.

## Runtime requirements and release gate

The call session fails setup when a required codec is unsupported; applications must request microphone/camera permissions and provide the remote Android `Surface` or iOS `SynqRemoteVideoView` for video calls. Browser calling requires HTTPS, microphone/camera permission, WebCodecs Opus and H.264 support, and a working ONX voice ticket/WebSocket gateway.

This source has TypeScript build/tests, Go server tests and Swift syntax parsing available in the build environment. Android Gradle compilation, iOS Xcode compilation, codec hardware availability, real-device A/V interoperability, packet-loss/jitter/congestion behavior, background-call lifecycle and security review are not verified here. Do not mark the release production-ready until those gates pass.


## Application permission configuration

iOS app targets must provide `NSMicrophoneUsageDescription` and `NSCameraUsageDescription` in their Info.plist and request AVAudioSession/camera access before starting calls. Android apps must request `RECORD_AUDIO` and, for video, `CAMERA` at runtime; the library manifest declares both permissions. The Android video call constructor requires a valid remote `Surface`; iOS requires a `SynqRemoteVideoView`.
