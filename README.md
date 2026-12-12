# Synq 4.11.0

Synq is a cross-platform communications SDK exploring a serverless, peer-to-peer communications architecture. The repository contains a TypeScript core and browser SDK, a Swift Package for iOS, and an Android Gradle library.

> **Implementation status:** the repository contains the original Synq source tree for TypeScript core, Web, Android and iOS. The current source still contains legacy relay-based messaging components and platform media components. The proposed Synq VoidMesh architecture is a design direction, not an implemented or validated replacement yet. Feature parity and end-to-end interoperability across all platforms are not certified.
>
> **Binary distribution:** publish the Android AAR and iOS `Synq.xcframework` as separate release artifacts when each has been built and validated. The source repository remains available here; binary files are not assumed to be present in the source folders. The current CI workflow is configured to create the iOS XCFramework and Android AAR artifacts, but do not describe either as verified until the corresponding workflow job succeeds.
>
> **Release status:** successful compilation is not proof of production readiness. Validate the published binaries on real devices, test cross-platform interoperability and complete an independent security review before production deployment.

## Supported regions

The project's current launch policy allows countries in **Africa, Asia, Europe and North America**. Oceania remains a future region. This is an eligibility policy, not proof that regional servers are deployed or that every country has live service coverage.

## Repository packages

| Package | Location | Intended environment |
|---|---|---|
| TypeScript core | `packages/synq-core` | Shared TypeScript applications |
| Web SDK | `packages/synq-web` | Browser apps and browser-based games |
| Android library | `packages/synq-android` | Android apps and Android game clients |
| iOS library | `packages/synq-ios` | iPhone/iPad apps and iOS games |
| Pulse v1 | `docs/PULSE-V1.md` | Shared binary packet codec |
| SOCM offline | `docs/SOCM-OFFLINE-CALLING.md` and `docs/SOCM-OFFLINE-IMPLEMENTATION-STATUS.md` | Partial native nearby/offline voice plus encrypted small-message/media frame APIs |
| SOCM cellular | `docs/SOCM-CELLULAR-DIRECT.md` | Direct encrypted Android/iOS cellular TCP path; reachable peer address required |
| VoidMesh design | `docs/VOIDMESH-DESIGN.md` | Broader serverless peer-to-peer architecture |

## Build and test

### TypeScript and web

From the repository root:

```bash
npm install
npm run build
npm test
```

### Android binary integration

Use the prebuilt Android AAR you distribute with your release. Put the file in your app module's `libs/` directory, then add:

```kotlin
dependencies {
    implementation(files("libs/synq-android-release.aar"))
}
```

The repository's Android source module is also available at `packages/synq-android` for contributors who need to inspect or integrate the original source. See [Android SDK usage](packages/synq-android/README.md) for Android integration details and current implementation status.

### iOS binary integration

Use the released `Synq.xcframework` binary for app integration. In Xcode, add the XCFramework to the app target's **Frameworks, Libraries, and Embedded Content** and select **Embed & Sign** when required for a dynamic framework. The source Swift package remains at `packages/synq-ios`.

## Synq VoidMesh: serverless communications design

Synq VoidMesh is the proposed peer-to-peer direction for messaging, voice/video calls and multilayer data transport. Its goal is to let devices discover and connect to one another directly, without requiring users to configure an ONX URL, HTTPS endpoint, VPS or centrally hosted Synq server.

**Important: VoidMesh is a design proposal, not a feature currently delivered by the published AAR or XCFramework.** The current SDK binaries must not be described as serverless until the peer discovery, connection, reliability, encryption and platform adapters have actually been implemented and tested.

The design is described in [VoidMesh architecture](docs/VOIDMESH-DESIGN.md). Direct device-to-device communication can avoid a central application server when the network permits it. Some networks block inbound connections or place devices behind carrier-grade NAT; without a relay or other reachable peer, a direct connection may fail. Devices that are offline cannot receive live messages. Store-and-forward can work only when another participating device is online and has the message.

Synq does not promise zero CPU or RAM. An idle SDK can avoid background work, but active discovery, encryption, messaging and calls necessarily consume some device resources. The design avoids GPU use for ordinary text messaging; video encoding/rendering may use hardware media acceleration.

## Web SDK status

The current Web SDK in this repository is the legacy relay-based implementation. It is not yet a serverless VoidMesh client. No browser-native SOCM cellular transport is implemented. Browsers do not expose arbitrary TCP sockets or a reliable way to force cellular routing. Synq intentionally does not use WebRTC; Web-to-native remote cellular calling remains unsupported until a non-WebRTC browser transport or native bridge is implemented and validated.

## iOS SDK status

The iOS package includes the shared `SynqPulse` codec, Bonjour-based local SOCM offline transport, and a separate direct cellular TCP transport with SGN-protected call signalling, Opus voice frames, and text/image/file messaging. Cellular peers must exchange a reachable host and port out of band; carrier NAT/firewalls can block direct connections. See [SOCM Cellular](docs/SOCM-CELLULAR-DIRECT.md). Builds and real-device interoperability are not yet verified.

## Use Synq in an Android app

Add the published AAR to your app module's `libs/` folder:

```kotlin
dependencies {
    implementation(files("libs/synq-android-release.aar"))
}
```

The original Android source remains in `packages/synq-android`. It includes a separate direct cellular transport and a local SOCM transport with encrypted small text/image/file and encoded-video-frame APIs. The offline voice-call prototype is one-to-one; complete offline group calls, camera-to-H.264 video-call integration, large attachment chunking and Web offline transport are not implemented. Cellular peers must exchange a reachable host and port out of band; carrier NAT/firewalls can block direct connections. See [SOCM Cellular](docs/SOCM-CELLULAR-DIRECT.md) and [SOCM offline implementation status](docs/SOCM-OFFLINE-IMPLEMENTATION-STATUS.md).

**Serverless status:** the current Android binary is not yet a VoidMesh client. The proposed peer discovery, direct device transport, multilayer routing, reliable message delivery and cross-platform calling layers still need implementation. Do not expect a VoidMesh API in this AAR yet.

## Use Synq in games

Use the SDK that matches the game's runtime—not one platform's package everywhere:

- **Browser games:** use `@luqmaan772/synq-web` from TypeScript/JavaScript browser code.
- **Android games:** integrate the Android Gradle library from Kotlin/Java Android code. The Android package includes the native SOCM cellular transport and voice/messaging APIs; game integrations must still connect their own player identity and UI.
- **iOS games:** integrate the Swift package from Swift/iOS code. Use the iOS APIs and validate media capture/transport on real devices.
- **Dedicated game servers:** a future VoidMesh game adapter may participate as a peer, subject to identity, authorization and lifecycle rules. The current repository does not yet provide this serverless adapter.

Keep gameplay networking and real-time voice separate. Synq messaging is not a replacement for authoritative game state, anti-cheat, matchmaking, or a low-latency game simulation transport.

## Minecraft integration

Minecraft has different extension environments, so choose the integration by edition and target:

### Minecraft Java Edition (Paper/Spigot server plugin)

A future Java plugin or mod adapter can expose a Minecraft player as a Synq peer. It must map Minecraft UUIDs to verified Synq peer identities, enforce permissions and run network work asynchronously rather than blocking the server tick thread.

**This adapter is not implemented yet.** The current ONX envelope and relay example belongs to the legacy architecture and is not the proposed VoidMesh API.

### Minecraft Bedrock Edition

Bedrock add-ons and Script API packs run in a different JavaScript environment from a normal browser. The browser package depends on browser APIs such as `fetch`, `crypto`, `WebSocket` and WebCodecs, which are not guaranteed in Bedrock Script API. Use a supported external bridge/service or a Bedrock-compatible transport adapter; do not import the web media SDK directly into a behavior pack and assume it will work.

### Game voice chat

For proximity or party voice, the Minecraft plugin/mod must manage player presence, party/proximity membership and consent, then connect a compatible native or web client to a Synq call session. The Paper adapter currently covers text delivery between online players on one server. It does not provide Minecraft voice chat or cross-server Synq networking.

## Architecture and security notes

- The existing ONX code is a legacy relay-based prototype; it is not the proposed VoidMesh architecture.
- VoidMesh is planned as direct peer-to-peer transport with independent discovery, connection, routing, reliability, encryption and media layers.
- Android and iOS now have separate direct cellular adapters; the browser package does not have a non-WebRTC direct cellular transport. Do not claim platform parity.
- Cellular frames use SGN AES-GCM with a host-supplied trusted pairwise key. Peer key establishment, replay protection, rotation and real-device security validation remain required.
- Do not log device credentials, session keys, plaintext private messages or decrypted attachments.

## Reliability and protocol documentation

- [Synq Pulse v1](docs/PULSE-V1.md) — shared wire format and TypeScript/Kotlin/Swift codecs.
- [SOCM Offline Calling](docs/SOCM-OFFLINE-CALLING.md) — native Android/iOS nearby offline voice-call prototype.
- [SOCM Offline Implementation Status](docs/SOCM-OFFLINE-IMPLEMENTATION-STATUS.md) — exact implemented features and remaining work.
- [SOCM Cellular](docs/SOCM-CELLULAR-DIRECT.md) — direct native cellular transport, messaging and current limitations.
- [QoS 4.11](docs/QOS-4.11.md) — jitter buffering, loss recovery and adaptive media decisions.
- [QoS 4.10](docs/QOS-4.10.md)
- [SGN/2 protocol](docs/SGN2-PROTOCOL.md)
- [Media architecture](docs/MEDIA-4.9.md)
- [Security review checklist](docs/SECURITY-REVIEW.md)

**Release status:** this source release is not production-certified. Require passing platform builds, automated tests, real-device interoperability testing and an independent security review before production deployment.
