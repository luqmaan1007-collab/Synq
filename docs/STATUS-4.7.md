# Synq 4.7 implementation status

## Added in this source build

- Verification completed in this environment: TypeScript core and web builds; 8 Node tests; Go relay tests including attachment authorization; Kotlin SGN/2 handshake smoke test; Swift source syntax parsing.

- SGN/2 signed ephemeral X25519 exchange on web, Android and iOS SDKs.
- Ed25519 signatures bind each hello to a device ID, role, call UUID, nonce and ephemeral X25519 public key.
- Transcript-bound HKDF-SHA256 derives separate AES-256-GCM and HMAC-SHA256 confirmation keys.
- Both sides produce and verify role-specific key-confirmation proofs. A new SGN/2 exchange creates a fresh ephemeral key epoch; applications must discard the previous session keys after successful confirmation.
- Web, Android and iOS attachment helpers encrypt files locally with a random AES-256-GCM file key, wrap that key under the SGN conversation key, upload ciphertext, and send metadata through ONX.
- ONX attachment storage is recipient-scoped and authenticated. The server stores ciphertext only and limits uploads to 20 MiB.
- Tests cover SGN/2 identity binding, matching session keys, key confirmation, encrypted frame interoperability, tamper rejection, and attachment authorization.

## Still not certified production-ready

- SGN/2 identity signing keys are generated in process in these SDK helpers. Android SGN/2 uses JCA Ed25519/X25519 providers (requires a compatible Android provider; API 33+ is the stated baseline). Persistent Android Keystore / iOS Keychain / browser non-extractable identity storage, identity recovery, device revocation and trust-on-first-use or verified-contact UX still need implementation. Swift was syntax-parsed here, not built against the iOS SDK; Kotlin SGN/2 was JVM-compiled and smoke-tested, but the complete Android library was not Gradle-built.
- SGN/2 has no independently audited double-ratchet protocol. Fresh ephemeral X25519 handshakes provide per-session forward secrecy when ephemeral private keys are discarded, but not a full asynchronous post-compromise security ratchet.
- The current live call path still uses PCM16 audio. Opus encoder/decoder integration, jitter buffers, packet-loss concealment, adaptive bitrate and congestion control are not complete.
- Video call media capture, H.264 encode/decode, frame fragmentation/reassembly, keyframe recovery and native/web interoperability are not complete. Call signalling alone is not video calling.
- Attachments are currently exposed through the SDK helpers, but upload cleanup/expiry, resumable transfer, malware scanning policy, quotas, CDN/object storage and full native-device integration testing remain operational tasks.
- Android Gradle and iOS Xcode builds, physical-device cross-platform calls, load tests, penetration tests, independent cryptographic review and multi-region deployment are not verified in this environment.

Do not deploy this source build as a production communications service until these items are completed and independently tested.
