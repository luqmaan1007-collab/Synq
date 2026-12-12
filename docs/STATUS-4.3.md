# Synq 4.3 implementation status

## Implemented in this source tree
- ONX authenticated enrollment with operator bootstrap secret.
- Device bearer-token authentication for message submission and polling.
- Atomic JSON state persistence for registered devices and recipient queues.
- Message expiry filtering and bounded HTTP request body.
- UDP voice endpoint registration and recipient-address forwarding; bearer token is not forwarded to the recipient.
- TypeScript ONX message send/poll client.
- Android and iOS UDP frame adapters.
- Native Android AudioRecord/AudioTrack and iOS AVAudioEngine PCM capture/playback.
- WebCrypto Ed25519/X25519 identity primitives and AES-GCM vault primitives.

## Not yet production complete
- ONX node clustering, database migrations, backup/restore, rate limiting, quotas, monitoring and DDoS controls.
- End-to-end encryption handshake and key rotation must be integrated into all platform messaging and voice APIs; current UDP relay authentication is device-to-node, not a substitute for end-to-end encryption.
- Voice codec, packet-loss concealment, adaptive jitter buffer, congestion control and call state/reconnect logic.
- Complete Android GATT central/peripheral service and fragmentation/reassembly; BLE is not the intercontinental transport.
- iOS MultipeerConnectivity entitlement/permission integration and real-device validation.
- Native keychain/Android Keystore persistence wrappers.
- Production Minecraft plugin networking/authentication and message delivery.
- Full native builds and interop tests on actual Android and iOS devices.

Do not market this version as a finished public telephone carrier or as guaranteed emergency calling.
