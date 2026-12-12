# Synq 4.4.0 implementation status

Implemented and locally verified:
- Go ONX message queue service and ODC binary UDP frame codec/relay.
- ODC wire format: bounded binary framing, sender HMAC authentication, sequence and call ID fields.
- Go tests cover ODC round-trip, tamper rejection and oversized payload rejection.
- TypeScript core compiles and its four existing core tests pass.
- Native device-mesh code, BLE permissions, MultipeerConnectivity and WebRTC adapter were removed.

Not production complete: Android and iOS UDP clients have not yet been ported to the ODC binary frame format (their current adapter source is still the earlier JSON framing); SGN key agreement is not yet integrated end-to-end into every message and voice path; voice codec, jitter buffer, congestion control, replay windows and call reconnect logic are incomplete; the Paper plugin is a foundation rather than a complete authenticated bridge; no regional ONX infrastructure is deployed; no Android/iOS device interoperability, load, penetration or security audit has been performed.
