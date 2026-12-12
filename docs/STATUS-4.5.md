# Synq 4.5 implementation status

## Implemented in this source release

- ODC/1 binary UDP framing is implemented in Go, Kotlin and Swift with the same byte layout and HMAC-SHA256 packet authentication.
- ONX/1 message envelopes are interoperable across the TypeScript web/core client and native Android/iOS message clients.
- Message queues persist to disk; polling no longer deletes messages. Clients can acknowledge delivered message IDs through `/v1/ack`.
- The ONX HTTP service supports browser CORS. Set `SYNQ_ALLOWED_ORIGINS` to a comma-separated allowlist in deployment; an unset value permits any origin and is intended only for development.
- The UDP relay authenticates source datagrams and re-authenticates forwarded packets with the recipient's device token, so device tokens are not shared between endpoints.
- Country policy contains country-code allowlists for all countries in Africa, Asia and Europe, including transcontinental countries in both relevant regions. North America and Oceania remain future regions.
- Native device-mesh code and WebRTC/TURN dependencies are not part of this release.

## Not certified production-ready

This source has not been deployed as a multi-region service. There are no operational ONX points of presence in Africa, Asia or Europe, so the country allowlist is policy data, not proof of global reachability. Native Android and iOS SDKs cannot be built in this Linux environment because Android SDK tooling and Apple's iOS SDK are unavailable; Swift's iOS `Network` framework is not present on Linux. The iOS package therefore needs an Xcode/iOS build, and the Android library needs an Android Gradle build on an SDK-equipped runner.

The media path still needs a production voice codec (the current native SNC path is PCM16), SGN end-to-end session establishment and key rotation on native platforms, replay windows, jitter buffering, packet-loss concealment, congestion control, reconnect handling, push notifications, rate limits, abuse controls, observability, load testing and an independent security review. The UDP HMAC authenticates packets to the relay/recipient; it does not itself encrypt audio. Do not expose this source as a production communications service until these items are completed and tested.
