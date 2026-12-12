# Synq 4.6 implementation status

## Implemented in this source build

- ONX/1 store-and-forward messages are shared across web, Android and iOS clients.
- Optional SGN/1 encrypted text-message helpers are present in web, Android and iOS. The common frame is `nonce(12) || AES-GCM(ciphertext+tag)` with the conversation UUID as authenticated data.
- SGN session-key primitives use X25519 + HKDF-SHA256 with `salt=context` and `info="Synq SGN session"`. Android and web were checked for cross-runtime key derivation and encrypted-frame interoperability.
- Native Android and iOS call-session wrappers connect ONX call invitations, ODC voice transport and SGN AES-GCM encrypted SNC frames.
- Web has an ODC/1 WebSocket voice client and a browser SNC microphone/playback path. Browsers cannot open arbitrary UDP sockets, so the web client sends the same ODC binary frames through the authenticated WebSocket gateway. The gateway relays to native UDP peers and other web peers.
- Browser voice frames are 20 ms mono PCM16 at 16 kHz, encrypted before they enter ODC. Android capture now emits fixed 320-sample frames; iOS capture resamples to 16 kHz mono and emits fixed frames.
- WebSocket voice access uses a short-lived, single-use ticket issued after ONX device authentication. ODC HMAC authentication and sequence checks are applied at the gateway.
- Region policy includes all 54 African countries and broad country-code lists for Asia and Europe, including transcontinental countries. North America and Oceania remain future regions.
- No native device mesh, WebRTC or TURN dependency is used.

## Not certified production-ready

- PCM16 is an interoperability baseline, **not a production voice codec**. Opus encoder/decoder integration is still required on web, Android and iOS, with compatible packetization and negotiation.
- SGN X25519/HKDF/AES-GCM primitives are implemented, but a complete authenticated key exchange is not: native Ed25519 identity signing, signed hello verification, identity binding, key confirmation, rotation and forward secrecy lifecycle are not complete. Do not trust unauthenticated public keys in a hostile network.
- The iOS implementation has only been syntax-parsed here; it requires an Xcode/iOS SDK build and real-device testing. Android full Gradle build requires an Android SDK runner. Only the standalone Kotlin SGN primitive was JVM-compiled and tested here.
- The browser call path requires a secure context (HTTPS/localhost), microphone permission and a modern browser with WebSocket/Web Audio support. Browser-to-native calls require both apps to use the same authenticated SGN session key and call UUID.
- The server has not been deployed to multi-region points of presence. Country allowlists are eligibility policy, not proof of worldwide network availability.
- Production work still includes Opus, authenticated signed key exchange, jitter buffering, packet-loss concealment, congestion control, reconnects, push notifications, rate limits, abuse controls, observability, load testing and independent security review.
