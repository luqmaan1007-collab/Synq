# Synq 4.8 media implementation

## Codec choices

- Voice: Opus, 48 kHz mono, 20 ms frames, nominal 24 kbit/s. Opus is the shared encoded bitstream; it is not a Synq-invented codec.
- Video: H.264/AVC, realtime low-latency profile, target 640x360 at 24 fps and 700 kbit/s. Implementations must negotiate actual device capabilities.
- Security: each encoded media fragment is encrypted by the SGN session cipher before being sent as an ODC payload. ODC's outer HMAC is transport authentication, not a replacement for end-to-end encryption.
- Browser transport: ODC frames travel through the authenticated WebSocket gateway because ordinary browsers cannot open raw UDP sockets.

## Source included

- Web: `SynqWebOpus`, `SynqWebH264`, and `SynqWebRealtimeMedia` use WebCodecs, getUserMedia, SGN encrypt/decrypt callbacks, and bounded fragment assembly for the shared ODC payload limit.
- Android: `SynqOpusCodec` uses Android `MediaCodec`; `SynqH264Codec` uses Android `MediaCodec`; `SynqCameraCapture` supplies front-camera I420 frames.
- iOS: `SynqOpusCodec` uses Core Audio's Opus format through `AVAudioConverter`; `SynqH264Codec` uses VideoToolbox; `SynqCameraCapture` supplies camera pixel buffers.

## Important integration boundary

This source release adds the codec and capture engines, but it does not yet complete the end-to-end native call-session wiring. In particular, native apps still need the same authenticated SGN fragment packetizer/reassembler connected to their ONXVoice callbacks, and a complete remote H.264 render surface/UI. The Android/iOS media APIs also require full platform builds and hardware validation. WebCodecs availability is runtime-dependent; unsupported browsers must fail the call setup cleanly or use a separately negotiated supported codec.

No release should be described as production-ready until Android Gradle and iOS Xcode builds, browser compatibility checks, Android/iOS/web interop tests, jitter/loss/congestion testing, device-permission flows, and independent security review pass.
