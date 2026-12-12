# Synq 4.8 status

Implemented in source:
- Shared codec selection: Opus voice and H.264/AVC video.
- WebCodecs Opus encoder/decoder and H.264 encoder/decoder with microphone/camera capture, SGN callback encryption, ODC-sized media fragmentation, bounded reassembly and remote canvas playback.
- Android MediaCodec Opus and H.264 engine source plus Camera2 YUV capture source.
- iOS AVAudioConverter Opus, VideoToolbox H.264 and AVCapture camera source.
- Existing ONX/ODC transports remain the shared cross-platform carrier; browser uses WebSocket gateway and native clients use UDP.

Verified in this environment:
- TypeScript core and web builds pass.
- Existing 8 Node tests pass.
- Go relay tests pass.
- Swift syntax parsing passes for new Opus, H.264 and camera sources.

Not yet verified or completed:
- Full Android Gradle build (Android SDK is not installed in this environment).
- Full iOS Xcode build (Xcode/iOS SDK is not installed in this environment).
- Native SynqCallSession does not yet wire the new Opus/H.264 engines and shared fragment reassembly into live calls.
- Native remote-video rendering surface, keyframe/SPS/PPS negotiation and complete call UI integration.
- Real device Opus/H.264 interoperability and WebCodecs support matrix.
- Jitter buffers, packet-loss concealment, adaptive bitrate, congestion control, frame pacing, thermal/battery testing and production telemetry.
- Independent security review and production deployment.

This is an engineering source build, not a certified production release.
