# Synq 4.11.0

Synq is a cross-platform communications SDK exploring a serverless, peer-to-peer communications architecture. The repository contains a TypeScript core and browser SDK, a Swift Package for iOS, and an Android Gradle library.

> **Implementation status:** the repository contains the original Synq source tree for TypeScript core, Web, Android and iOS. The current source still contains legacy relay-based messaging components and platform media components. The proposed Synq VoidMesh architecture is a design direction, not an implemented or validated replacement yet. Feature parity and end-to-end interoperability across all platforms are not certified.
>
> **Binary distribution:** publish the Android AAR and iOS `Synq.xcframework` as separate release artifacts when each has been built and validated. The source repository remains available here; binary files are not assumed to be present in the source folders. The current CI workflow is configured to create the iOS XCFramework and Android AAR artifacts, but do not describe either as verified until the corresponding workflow job succeeds.
>
> **Release status:** successful compilation is not proof of production readiness. Validate the published binaries on real devices, test cross-platform interoperability and complete an independent security review before production deployment.

## Supported regions

The project's current launch policy allows countries in **Africa, Asia and Europe**. North America and Oceania are future regions. This is an eligibility policy, not proof that regional servers are deployed or that every country has live service coverage.

## Repository packages

| Package | Location | Intended environment |
|---|---|---|
| TypeScript core | `packages/synq-core` | Shared TypeScript applications |
| Web SDK | `packages/synq-web` | Browser apps and browser-based games |
| Android library | `packages/synq-android` | Android apps and Android game clients |
| iOS library | `packages/synq-ios` | iPhone/iPad apps and iOS games |
| VoidMesh design | `docs/VOIDMESH-DESIGN.md` | Proposed serverless peer-to-peer architecture |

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

## Use Synq in a web app

Install the published web package (replace the version with the release you intend to use):

```bash
npm install @luqmaan772/synq-web
```

Import the web-specific API from browser code:

```ts
import { SynqWebONX } from "@luqmaan772/synq-web";

const synq = new SynqWebONX(
  "https://your-onx-host.example",
  "browser-device-123",
  accessToken
);

const now = Date.now();

await synq.send({
  v: 1,
  id: crypto.randomUUID(),
  from: synq.deviceId,
  to: "recipient-device-id",
  kind: "message",
  createdAt: now,
  expiresAt: now + 7 * 24 * 60 * 60 * 1000,
  hops: 0,
  maxHops: 12,
  payload: { text: "Hello from the web app" }
});

const incoming = await synq.poll();
console.log(incoming);
```

The current browser SDK still uses its legacy relay transport. The proposed VoidMesh browser transport is not implemented; browsers cannot open raw UDP sockets, so a browser-specific peer transport adapter is required. Check device support before enabling media:

```ts
import { detectSynqWebCapabilities } from "@luqmaan772/synq-web";

const capabilities = await detectSynqWebCapabilities();
if (!capabilities.microphone || !capabilities.opus) {
  console.warn("This browser/device does not report the required audio support.");
}
```

Camera/microphone access requires a browser secure context and user permission. Codec support varies by browser and device. This browser platform constraint does not mean Synq VoidMesh uses HTTPS as its proposed transport protocol.

## Use Synq in an Android app

Add the Android library module to your Gradle project. For a local checkout, include the Synq module in `settings.gradle.kts`:

```kotlin
include(":synq-android")
project(":synq-android").projectDir = file("../Synq/packages/synq-android")
```

Add the dependency to the Android app module:

```kotlin
dependencies {
    implementation(project(":synq-android"))
}
```

Use the Android-specific Kotlin API from Android source code:

```kotlin
import dev.synq.android.SynqAndroid
import dev.synq.android.SynqAndroidConfig

val synqVersion = SynqAndroid.VERSION

val config = SynqAndroidConfig(
    baseUrl = "https://your-onx-host.example",
    deviceId = "android-device-123",
    accessToken = accessToken
)
```

The Android package includes its current configuration and media-related source. It does not yet implement the proposed VoidMesh peer discovery, direct transport, multilayer routing or complete end-to-end calling stack. Do not treat the current AAR as a serverless calling or messaging implementation.

The library manifest declares Internet, microphone and camera permissions. Android apps must still request runtime microphone/camera permission from the user before capture.

## Use Synq in an iOS app

Add the Swift package in Xcode using the repository URL and select the release tag you want, or add a local package at `packages/synq-ios`.

Import the iOS package from Swift code:

```swift
import Synq
import Foundation

let relayURL = URL(string: "https://your-onx-host.example")!

let onx = ONXMessaging(
    baseURL: relayURL,
    deviceID: "ios-device-123",
    token: accessToken
)

let messageID = try await onx.sendMessage(
    to: "recipient-device-id",
    text: "Hello from iOS"
)
print(messageID)
```

For encrypted message frames, the package also exposes `sendEncryptedMessage(to:text:sessionKey:conversationID:)` and `decryptMessage(frameBase64URL:sessionKey:conversationID:)`. Supply a securely established 32-byte session key; do not hard-code keys or put access tokens in source control.

The package includes native codec and capture components. Their availability depends on the device, OS version, permissions and supported media formats. Validate call setup, key management, packet transport, audio routing, interruptions and background behavior on physical devices before shipping.

## Use Synq in games

Use the SDK that matches the game's runtime—not one platform's package everywhere:

- **Browser games:** use `@luqmaan772/synq-web` from TypeScript/JavaScript browser code.
- **Android games:** integrate the Android Gradle library from Kotlin/Java Android code. The current Android package is only a library shell/configuration API; full game chat/voice support is not implemented yet.
- **iOS games:** integrate the Swift package from Swift/iOS code. Use the iOS APIs and validate media capture/transport on real devices.
- **Dedicated game servers:** connect server-side code to your authenticated ONX relay using a server-side client/adapter. Never embed a server secret or privileged relay credential in a distributed game client.

Keep gameplay networking and real-time voice separate. Synq messaging is not a replacement for authoritative game state, anti-cheat, matchmaking, or a low-latency game simulation transport.

## Minecraft integration

Minecraft has different extension environments, so choose the integration by edition and target:

### Minecraft Java Edition (Paper/Spigot server plugin)

A Java server plugin can act as a **server-side bridge** between Minecraft events and your ONX relay. It should use a server-held relay credential, map Minecraft UUIDs to Synq device IDs, and call the relay from asynchronous tasks rather than blocking the server tick thread.

The bridge sends the same ONX envelope shape as other clients:

```json
{
  "v": 1,
  "id": "unique-message-id",
  "from": "minecraft-player-device-id",
  "to": "recipient-device-id",
  "kind": "message",
  "createdAt": 1730000000000,
  "expiresAt": 1730604800000,
  "hops": 0,
  "maxHops": 12,
  "payload": { "text": "Hello from Minecraft" }
}
```

This is the protocol envelope, not a ready-made Paper plugin. You must implement the plugin event listeners, player/device identity mapping, permission checks, async HTTP client, relay authentication and message delivery. Do not expose the server credential to players.

### Minecraft Bedrock Edition

Bedrock add-ons and Script API packs run in a different JavaScript environment from a normal browser. The browser package depends on browser APIs such as `fetch`, `crypto`, `WebSocket` and WebCodecs, which are not guaranteed in Bedrock Script API. Use a supported external bridge/service or a Bedrock-compatible transport adapter; do not import the web media SDK directly into a behavior pack and assume it will work.

### Game voice chat

For proximity or party voice, the Minecraft plugin/mod must manage player presence, party/proximity membership and consent, then connect a compatible native or web client to a Synq call session. The complete Android native call stack is not available yet, and Minecraft integration is not included as a ready-made plugin in this repository.

## Architecture and security notes

- The existing ONX code is a legacy relay-based prototype; it is not the proposed VoidMesh architecture.
- VoidMesh is planned as direct peer-to-peer transport with independent discovery, connection, routing, reliability, encryption and media layers.
- Browser, Android and iOS require different platform transport adapters; do not assume one implementation works identically on every platform.
- End-to-end encryption, peer authentication, replay protection and safe key rotation are mandatory design requirements, not completed features of the proposal.
- Do not log device credentials, session keys, plaintext private messages or decrypted attachments.

## Reliability and protocol documentation

- [QoS 4.11](docs/QOS-4.11.md) — jitter buffering, loss recovery and adaptive media decisions.
- [QoS 4.10](docs/QOS-4.10.md)
- [SGN/2 protocol](docs/SGN2-PROTOCOL.md)
- [Media architecture](docs/MEDIA-4.9.md)
- [Security review checklist](docs/SECURITY-REVIEW.md)

**Release status:** this source release is not production-certified. Require passing platform builds, automated tests, real-device interoperability testing and an independent security review before production deployment.
