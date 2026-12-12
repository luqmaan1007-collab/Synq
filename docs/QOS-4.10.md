# Synq QOS/1 — media reliability and device compatibility

## Playout and jitter

- Audio and video use independent bounded sequence queues (128 units maximum).
- The startup window reorders packets before selecting the initial sequence.
- Inter-arrival jitter uses a smoothed RFC3550-style estimator.
- Target playout delay adapts within 40–180 ms for audio and 70–260 ms for video.
- Late/duplicate units are rejected; gaps are surfaced to the caller; queues expire through bounded capacity and session reset.

## Loss recovery

- Native call sessions cache recently sent SGN ciphertext by stream/frame ID; the web ODC voice transport caches media fragments by stream/frame ID. Caches are bounded and expire after 1.5 seconds.
- Jitter buffers report missing sequence ranges. Android/iOS sessions send ONX `media-feedback` envelopes; web emits a feedback callback for the app to route through `SynqWebONX.sendMediaFeedback`.
- Call sessions expose `handleMediaFeedback` so the app's authenticated ONX poll handler can route NACKs to cached ciphertext and PLIs to the H.264 encoder's keyframe request.
- Retransmission resends already encrypted fragments; it does not decrypt or reuse an AEAD nonce for new plaintext.
- Feedback envelopes are authenticated by the ONX account transport, not independently end-to-end signed. Apps must validate sender, recipient, call ID, stream and rate limits before invoking `handleMediaFeedback`.
- The app must connect its ONX poll loop to `handleMediaFeedback`; the SDK does not own the application's background polling lifecycle.

## Adaptive bitrate

- Smoothed RTT, loss rate and send-queue delay feed a conservative AIMD controller.
- Video bitrate is clamped to 120 kbps–1.8 Mbps; the controller also returns recommended resolution/frame-rate tiers (320×180/12, 480×270/18 and up to 1280×720/24).
- Opus target bitrate changes between 16 and 24 kbps where the platform encoder accepts live reconfiguration.
- Web applies the selected bitrate/resolution/frame-rate to WebCodecs. Android and iOS currently apply live bitrate and keyframe requests; their capture resolution/frame-rate remain at the configured session size. Their returned resolution tiers are advisory until native camera/encoder recreation is integrated.
- `updateNetworkQuality` is exposed on the web/native call session. A deployment should feed it measured transport statistics at 1–2 second intervals. The SDK does not claim to measure end-to-end RTT/loss automatically; the application/relay telemetry must supply those samples.

## Device compatibility

- Web probes WebCodecs Opus/H.264 encode/decode support before starting media.
- Android queries `MediaCodecList`, codec directions, camera presence, microphone capture availability and H.264 size ranges.
- iOS probes Core Audio Opus, VideoToolbox H.264 encode/decode and camera/microphone presence.
- Unsupported capabilities fail closed with an explicit codec/device error. The SDK does not silently claim compatibility or change codecs without negotiated support.
- Runtime checks do not replace real-device qualification across OS versions, vendors, camera formats, thermal states, Bluetooth routes and browser implementations.

## Remaining release gates

- End-to-end authenticated NACK/PLI signalling and retransmit integration across the deployed ONX relay.
- Physical-device test matrix and long-duration/thermal/network-impairment tests.
- Native Android Gradle and iOS Xcode builds on their official SDK toolchains.
- Independent third-party security audit. No independent audit has been performed by this source build; see `SECURITY-REVIEW.md`.
