# Synq 4.9.0 status

## Implemented in source

- Android and iOS call sessions now wire native Opus audio capture/encoding, SGN AES-GCM fragment sealing, ODC voice transport, fragment reassembly, Opus decoding and speaker playback.
- Android and iOS call sessions now optionally wire camera capture, H.264 encoding, SPS/PPS + dimensions in the shared SNHC envelope, SGN encryption, ODC transport, H.264 decoding and remote rendering (Android `Surface`, iOS `SynqRemoteVideoView`).
- Web uses the same SNM1 fragment header and 1,054-byte fragment payload budget as native clients; it feature-detects WebCodecs Opus/H.264 and uses an authenticated ONX WebSocket gateway.
- H.264 uses a shared SNHC configuration envelope with dimensions, SPS/PPS and AVCC access units, allowing browser/native decoder setup from the same call media stream.
- Media reassembly is bounded by frame size, active-frame count and expiry.
- Opus uses 48 kHz mono PCM input and 20 ms frames on native audio capture paths.

## Verified in this environment

- TypeScript core and web builds pass.
- 11 Node tests pass, including shared SNM1 wire-header and fragmentation checks.
- Go ONX relay tests pass.
- Swift sources pass syntax parsing. The standalone Kotlin SNM1 fragment/reassembly source compiles, and Kotlin/Swift header smoke tests produce identical bytes.

## Not verified; required before production

- Android Gradle build and Android SDK compilation are not available in this environment.
- iOS Xcode/iOS SDK compilation is not available in this environment; Swift syntax parsing is not equivalent to an iOS build.
- Real Android ↔ iOS ↔ web calls with physical microphones, cameras, audio routes and display surfaces have not been tested.
- Codec availability differs by device/browser; unsupported Opus/H.264 devices currently fail setup rather than negotiate an alternate production codec.
- Network quality systems still need jitter buffering, packet-loss concealment, retransmission policy for video keyframes, adaptive bitrate, congestion control, lifecycle recovery and telemetry.
- App integrations must request camera/microphone permissions and provide the remote Android `Surface` or iOS `SynqRemoteVideoView`.
- Production identity-key persistence, deployment, load testing and independent security review remain release gates.

This is an integrated source implementation, not a production-certified calling service. Do not claim production readiness until the listed platform and real-device checks pass.
