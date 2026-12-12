# Synq 4.11.0

Synq is a cross-platform communications SDK and self-hostable ONX relay prototype. The repository contains a TypeScript core and browser SDK, a Swift Package for iOS, and an Android Gradle library.

> **Implementation status:** the web SDK exposes ONX messaging and browser media classes. The iOS package contains native messaging, codec and call-session source. The Android package includes its Gradle library, configuration API and native camera-capture source, but its full native ONX, audio/Opus pipeline and call-session implementation is not yet complete. A successful build only proves compilation, not production readiness or end-to-end interoperability.
>
> **Latest CI verification:** the iOS Release build passed. The Android Release build failed during Kotlin compilation in `SynqCameraCapture.kt`; a fix for the camera-manager scope and FPS-range typing has been committed to the current build branch. Android is **pending re-verification** and must not be considered passed until the next CI run succeeds.

## Supported regions

The project's current launch policy allows countries in **Africa, Asia and Europe**. North America and Oceania are future regions. This is an eligibility policy, not proof that regional servers are deployed or that every country has live service coverage.

## Repository packages

| Package | Location | Intended environment |
|---|---|---|
| TypeScript core | `packages/synq-core` | Shared TypeScript applications |
| Web SDK | `packages/synq-web` | Browser apps and browser-based games |
| Android library | `packages/synq-android` | Android apps and Android game clients |
| iOS library | `packages/synq-ios` | iPhone/iPad apps and iOS games |
| ONX relay prototype | `server/onx` | Self-hosted message relay |

## Build and test

### TypeScript and web

From the repository root:

```bash
npm install
npm run build
npm test
```

### Android library (AAR)

Requirements: JDK 17, Android SDK Platform 35, Android Build Tools 35.0.0, and Gradle 8.9.

```bash
gradle --no-daemon :synq-android:assembleRelease
```

The AAR is written to:

```text
packages/synq-android/build/outputs/aar/
```

### iOS Swift package

Requirements: macOS, Xcode 16 or newer, and the iOS SDK.

```bash
cd packages/synq-ios
swift build
```

To build the Swift package locally:

```bash
swift build
```

The GitHub Actions iOS job archives both generic iOS device and iOS Simulator builds, then combines their frameworks into:

```text
Synq.xcframework
```

Download the **`synq-ios-xcframework`** artifact from the successful **Native library builds** workflow run. Add `Synq.xcframework` to your Xcode project and link it to your app target. The separate `Synq.o` object file and `.swiftmodule` metadata are build products, not the SDK distribution.

GitHub Actions also builds the Android AAR independently. The iOS XCFramework and Android AAR are uploaded only when their respective jobs pass.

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

The browser SDK uses authenticated HTTP endpoints for ONX. Browser media uses browser-supported Web APIs and the WebSocket ODC gateway; browsers cannot open raw UDP sockets. Check device support before enabling media:

```ts
import { detectSynqWebCapabilities } from "@luqmaan772/synq-web";

const capabilities = await detectSynqWebCapabilities();
if (!capabilities.microphone || !capabilities.opus) {
  console.warn("This browser/device does not report the required audio support.");
}
```

Camera/microphone access requires a secure context (HTTPS or localhost) and user permission. Codec support varies by browser and device.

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

The Android package includes the version/configuration API and a Camera2-based front-camera capture adapter that converts camera frames to I420. It does **not yet** provide the complete Android ONX client, audio/Opus pipeline, end-to-end H.264 encode/decode pipeline, call session, or media transport. The configuration object does not itself connect to the relay. Do not treat this as a complete calling or messaging implementation.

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

- ONX messages use authenticated relay requests with device identity and bearer-token authorization.
- The web SDK transports browser media through a WebSocket gateway; browser code cannot use raw UDP.
- Native voice transport and browser transport are different platform adapters. Do not assume a transport is interchangeable without protocol and interoperability tests.
- Establish session keys through the documented SGN protocol; never invent, reuse or hard-code production keys.
- Use TLS, short-lived scoped tokens, server-side authorization, rate limits and abuse controls.
- Do not log bearer tokens, session keys, plaintext private messages or decrypted attachments.

## Reliability and protocol documentation

- [QoS 4.11](docs/QOS-4.11.md) — jitter buffering, loss recovery and adaptive media decisions.
- [QoS 4.10](docs/QOS-4.10.md)
- [SGN/2 protocol](docs/SGN2-PROTOCOL.md)
- [Media architecture](docs/MEDIA-4.9.md)
- [Security review checklist](docs/SECURITY-REVIEW.md)

**Release status:** this source release is not production-certified. Require passing platform builds, automated tests, real-device interoperability testing and an independent security review before production deployment.
