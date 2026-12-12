# Synq 4.10.0 status

## Added

- Adaptive bounded jitter/playout buffers on web, Android and iOS with startup reordering, duplicate/late rejection, gap detection and bounded queues.
- Smoothed jitter estimator and adaptive playout targets.
- AIMD adaptive bitrate controller with bounded video bitrate/resolution/frame-rate recommendations and Opus bitrate targets. Web applies all tiers; native clients apply bitrate/keyframe changes while retaining their configured capture dimensions/frame rate.
- WebCodecs, Android MediaCodec/Camera feature, and iOS Core Audio/VideoToolbox device capability probes; call setup fails clearly when required codec capabilities are absent.
- Native and web call-session network-quality update APIs; native video encoders expose bitrate and keyframe controls.
- Bounded short-lived ciphertext retransmission caches for selective recovery.
- QOS/1 and independent security-review hand-off documentation.

## Verified in this environment

- TypeScript core/web builds pass.
- Node test suite passes, including jitter ordering/gap detection, bitrate adaptation and retransmission-cache bounds.
- Go ONX tests pass.
- Standalone Kotlin QOS source compiles.
- Swift syntax parsing passes for QOS/device/call/media source files.

## Not verified / release blockers

- Full Android Gradle build with official Android SDK and full iOS Xcode build with official iOS SDK.
- Physical verification of NACK/PLI feedback delivery through a deployed ONX relay. Feedback messages use authenticated ONX accounts but are not independently end-to-end signed; app handlers must validate sender/recipient/call ID and rate-limit requests.
- Physical Android/iOS/browser interoperability, OEM codec quirks, camera/microphone permission lifecycle, Bluetooth route changes, thermal throttling and network-impairment tests.
- Real measured transport telemetry feeding `updateNetworkQuality` in a deployed client.
- Independent third-party security audit. No external auditor has reviewed this release.

This is a source implementation with QoS mechanisms and compatibility probes, not a production certification. Do not claim production readiness until every release blocker is closed.
