# Synq 4.11.0 — feedback routing and live capture adaptation

## ONX feedback dispatch

- Web: `SynqWebONX.registerMediaCall`, `dispatchMediaFeedback`, and `pollAndDispatchMediaFeedback` route feedback by call ID, recipient device and expected peer. `SynqWebCall` registers its handler and connects the jitter-buffer NACK/PLI callback to `sendMediaFeedback`; it unregisters on stop. Use `pollAndDispatchMediaFeedback()` in the app poll loop, then process the returned non-feedback packets.
- Android: `SynqOnxMessaging.dispatchMediaFeedback` and `pollAndDispatchMediaFeedback` validate recipient, sender, call ID, stream, action and count before invoking `SynqCallSession.handleMediaFeedback`.
- iOS: `ONXMessaging.dispatchMediaFeedback` and `pollAndDispatchMediaFeedback` do the equivalent using an active-call dictionary keyed by UUID.

Only successfully routed feedback is acknowledged by the convenience poll methods. Unmatched or malformed packets are returned to the application for normal handling/review.

## Live adaptive capture

- Android: when the QoS tier changes, `SynqCallSession` stops the current Camera2 capture, recreates the H.264 encoder at the selected even dimensions and bitrate/frame rate, and restarts capture using an available camera FPS range.
- iOS: the call session recreates VideoToolbox at the selected dimensions/frame rate/bitrate, switches AVCaptureSession preset and camera frame duration, and scales camera pixel buffers to the encoder dimensions.
- Web: the WebCodecs encoder continues applying bitrate, width, height and frame-rate changes directly.

Native resolution changes are necessarily a controlled capture/encoder reconfiguration, not a single instantaneous codec property update. A brief video interruption may occur during a tier transition; audio remains running.

## Integration

Applications should use the `pollAndDispatchMediaFeedback` convenience methods (or call `dispatchMediaFeedback` from their existing poll loop). Maintain the active call registry for the lifetime of each call. Web applications should use `SynqWebCall` and call `SynqWebONX.pollAndDispatchMediaFeedback()` on their normal ONX polling cadence. Continue validating call state and applying application-level rate limits.

## Validation status

Source-level checks and unit tests are run for this release. Full Android Gradle and iOS Xcode builds, three-platform device interoperability, and an independent security audit remain separate release gates; this release is not represented as production-certified.
