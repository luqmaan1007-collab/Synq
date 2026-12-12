# Synq — Cross-platform communications SDK

Synq is a communications SDK with a shared TypeScript core, a browser SDK, native Android and iOS libraries, and a Minecraft Paper integration. The repository includes encrypted protocol primitives, ONX messaging, media/QoS components, and the native SOCM (Synq Offline Calling Method) prototype.

**Current source/package version: 4.11.0.** The npm packages are scoped because the unscoped `synq` name is not owned by this project:

- Core: [`@luqmaan772/synq-core`](https://www.npmjs.com/package/@luqmaan772/synq-core)
- Web: [`@luqmaan772/synq-web`](https://www.npmjs.com/package/@luqmaan772/synq-web)

Install the published packages with:

```bash
npm install @luqmaan772/synq-core@latest
npm install @luqmaan772/synq-web@latest
```

The Web package re-exports the Core package and its ONX, media, and QoS modules. Android AAR and iOS XCFramework are separate native distributions; they are not npm packages.

> **Implementation and release status:** the APIs and examples below describe code present in this repository. SOCM is a native prototype, not a production-certified global calling service. A successful TypeScript compile or package dry-run does not certify Android/iOS builds, device interoperability, network reachability, or security. Test on real devices and complete an independent security review before production use.

## Packages and source layout

| Component | Source | Use |
|---|---|---|
| TypeScript Core | `packages/synq-core` | Shared protocol, cryptographic and utility code |
| Web SDK | `packages/synq-web` | Browser ONX messaging, media and QoS |
| Android SDK | `packages/synq-android` | Kotlin/Java Android library; SOCM transport, messaging and Opus call session |
| iOS SDK | `packages/synq-ios` | Swift package; SOCM transport, messaging and Opus call session |
| Minecraft Paper | `integrations/minecraft-paper` | Lightweight local player identity/chat commands |
| Protocol documentation | `docs/` | Pulse, SOCM, SGN, media and QoS specifications |

## What is implemented

### Shared TypeScript and Web

- Published scoped packages: `@luqmaan772/synq-core` and `@luqmaan772/synq-web`.
- Web package exports the Core SDK plus `SynqWebONX`, browser media components and QoS helpers.
- ONX client methods include `send`, `poll`, `acknowledge`, call invitation, encrypted attachment transfer, and media-feedback dispatch.
- Browser media code includes WebCodecs-based Opus/H.264 paths where the browser supports the required APIs, media fragmentation/reassembly, adaptive jitter buffering and bitrate adaptation.
- Browser voice transport uses the ONX voice-ticket/WebSocket gateway. It is not a raw browser TCP/UDP socket and is not the native SOCM LAN transport.

### Android and iOS SOCM

- Nearby peer discovery on a shared local network using Android NSD and iOS Bonjour.
- Direct TCP transport for SOCM frames; no WebRTC, STUN or TURN.
- Encrypted proximity handshake: the host app supplies a fresh, consented location and an existing 32-byte shared contact key. Coordinates are encrypted before exchange; peers outside the 15 km geographic policy or without valid key/location are rejected.
- SOCM frame types for call signalling, audio, text messages, file chunks, image chunks and proximity approval.
- Encrypted Opus call-session and encrypted messaging-session APIs.
- Optional direct cellular TCP connection APIs for a peer whose host and port are already known and reachable. This is not peer discovery or NAT traversal.

### QoS and media feedback

The 4.11 QoS work routes ONX media-feedback packets to the active call handler on Web, Android and iOS. The media path includes jitter buffering, packet-loss feedback/retransmission hooks and adaptive bitrate/capture decisions. Native camera resolution changes require encoder/capture reconfiguration and may briefly interrupt video.

### Minecraft Paper

The Paper integration provides local `/synq status`, `/synq id` and `/synq msg <player> <message>` commands. It is a local chat/identity integration, not a remote voice service or a Synq server mesh.

## Web quick start

Install the browser package:

```bash
npm install @luqmaan772/synq-web
```

The current `SynqWebONX` client talks to an ONX-compatible service endpoint supplied by your application. It does not create a server or provide serverless browser-to-native connectivity.

```ts
import { SynqWebONX, type SynqPacket } from "@luqmaan772/synq-web";

const onx = new SynqWebONX(
  "https://your-onx-service.example",
  "web-device-001",
  accessToken
);

// Send a message packet.
const now = Date.now();
const packet: SynqPacket = {
  v: 1,
  id: crypto.randomUUID(),
  from: "web-device-001",
  to: "recipient-device-id",
  kind: "message",
  createdAt: now,
  expiresAt: now + 60_000,
  hops: 0,
  maxHops: 12,
  payload: { text: "Hello from Synq Web" }
};

await onx.send(packet);

// Poll and acknowledge messages in your app's normal polling lifecycle.
const incoming = await onx.poll();
for (const message of incoming) {
  console.log("Received:", message);
  await onx.acknowledge([message.id]);
}
```

For media-feedback routing, register the active call handler and use the convenience poll method:

```ts
const unregister = onx.registerMediaCall(
  callId,
  remoteDeviceId,
  async (feedback) => {
    // Pass validated feedback to the matching active media call.
    return mediaCall.handleMediaFeedback(feedback);
  }
);

const result = await onx.pollAndDispatchMediaFeedback();
// Process result.packets as ordinary application packets.
// Call unregister() when the media call ends.
```

The browser voice implementation is built around `SynqWebODCVoice` and `SynqWebOpus`. It requires browser WebCodecs support, microphone permission, a secure browser context (HTTPS/localhost), an ONX-compatible voice gateway and application-provided SGN encryption/decryption callbacks. See [Web ONX](packages/synq-web/src/onx.ts), [Web media](packages/synq-web/src/media.ts), and [QoS 4.11](docs/QOS-4.11.md).

## Android integration

### Add the Android library

Use the Android AAR produced by the repository's native build workflow, or include the Android source module in your Gradle build. For an AAR copied to `app/libs/synq-android-release.aar`:

```kotlin
// app/build.gradle.kts
dependencies {
    implementation(files("libs/synq-android-release.aar"))
}
```

The Android library has a minimum SDK of API 26 (Android 8.0). Request runtime microphone and location permissions from the host application before using the corresponding features.

### Start SOCM and send an encrypted message

This example shows the actual native API shape. `contactKeys` and `sessionKey` must come from your application's authenticated contact/key-management flow; do not hard-code production keys.

```kotlin
import dev.synq.android.SOCMOfflineTransport
import dev.synq.android.SOCMOfflineMessagingSession
import dev.synq.android.SOCMProximity

val proximity = SOCMProximity(context)
val localPoint = proximity.lastKnownPoint()
    ?: error("Request location permission and obtain a fresh location")

val transport = SOCMOfflineTransport(context, "android-device-01")
transport.setLocalProximityPoint(localPoint)
transport.proximityKeyProvider = { peerId ->
    contactKeys[peerId] // exactly 32 bytes, or null
}
transport.onPeerFound = { peerId ->
    // This callback runs only after the encrypted 15 km proximity check passes.
}
transport.onError = { error -> error.printStackTrace() }
transport.start()

// Create this only for an already-approved peer, using its 32-byte session key.
val messages = SOCMOfflineMessagingSession(
    transport = transport,
    peerId = remotePeerId,
    sessionKey = sessionKey
)
messages.onMessage = { text ->
    // Update the conversation UI on the appropriate UI thread.
}
messages.sendMessage("Hello over SOCM")

// When finished:
messages.close()
transport.stop()
```

### Start an Android voice call

Request `RECORD_AUDIO` at runtime before starting or accepting a call.

```kotlin
import dev.synq.android.SOCMOfflineCallSession

val call = SOCMOfflineCallSession(
    context = context,
    transport = transport,
    peerId = remotePeerId,
    sessionKey = sessionKey,
    onIncomingCall = {
        // Show incoming-call UI; call.accept() after the user accepts.
    },
    onError = { error -> error.printStackTrace() }
)

// Caller:
call.call()

// Receiver, after user acceptance:
call.accept()

// End:
call.end()
```

### Android direct cellular path

`connectCellularPeer(host, port, remotePeerId, policy, ...)` is for an endpoint that is already known and reachable. The app must start SOCM and supply the correct peer key/proximity configuration first. A successful TCP connection does not mean the proximity handshake has passed; wait for `onPeerFound` before sending call or message frames.

## iOS integration

### Add the Swift package

In Xcode, choose **File → Add Package Dependencies → Add Local**, then select `packages/synq-ios`. The Swift package product and module are both named `Synq` and target iOS 15 or later.

For an app embedding the released `Synq.xcframework`, add the XCFramework to **Frameworks, Libraries, and Embedded Content** in the app target.

Add these privacy declarations to the host app's Info.plist:

- `NSLocalNetworkUsageDescription`: explain local peer discovery for SOCM.
- `NSBonjourServices`: include `_synq-socm._tcp`.
- `NSLocationWhenInUseUsageDescription`: explain the consent-based proximity check.
- `NSMicrophoneUsageDescription`: explain microphone use for calls.

### Start SOCM and send an encrypted message

```swift
import Synq
import Foundation

let transport = SOCMOfflineTransport(peerID: "ios-device-01")

// contactKeys must come from your app's authenticated contact/key storage.
// Each value supplied here must be a 32-byte shared contact key.
transport.proximityKeyProvider = { peerID in
    contactKeys[peerID]
}

let proximity = SOCMProximity()
proximity.onLocation = { point in
    guard let point else { return }
    do {
        try transport.setLocalProximityPoint(point)
        try transport.start()
    } catch {
        print("SOCM start failed:", error)
    }
}
proximity.requestPermission()

transport.onPeerFound = { peerID in
    // A peer is reported only after the encrypted geographic check succeeds.
}

let messages = try SOCMOfflineMessagingSession(
    transport: transport,
    peerID: remotePeerID,
    sessionKey: sessionKey
)
messages.onMessage = { text in
    // Update the conversation UI on the main queue.
}
try messages.sendMessage("Hello over SOCM")

// When finished:
messages.close()
transport.stop()
```

### Start an iOS voice call

```swift
let call = try SOCMOfflineCallSession(
    transport: transport,
    peerID: remotePeerID,
    sessionKey: sessionKey,
    onIncomingCall: {
        // Present incoming-call UI; call.accept() after user acceptance.
    },
    onEnded: {
        // Update call UI.
    },
    onError: { error in
        print("SOCM call error:", error)
    }
)

try call.call()
// On the receiving device, after user acceptance:
try call.accept()
// End:
call.end()
```

The app must obtain location permission and a fresh foreground location before calling `setLocalProximityPoint`. The `proximityKeyProvider` must return the already-established 32-byte key for that peer.

## Connectivity: what works and what does not

| Path | Current status |
|---|---|
| Android ↔ Android on the same Wi-Fi/hotspot | Native SOCM LAN discovery and TCP prototype |
| iOS ↔ iOS on the same Wi-Fi/hotspot | Native SOCM Bonjour and TCP prototype |
| Android ↔ iOS on the same LAN | Shared SOCM frame design; verify on physical devices before relying on interoperability |
| Native direct cellular TCP | API exists for a known, reachable host and port; not global discovery |
| Browser ↔ native through SOCM raw TCP | Not available; browsers do not expose portable raw TCP sockets |
| Browser ONX messaging/voice | Uses the configured ONX-compatible service and voice WebSocket gateway |
| Offline delivery when both devices are offline | Not available; delivery requires a live path or a separately implemented store-and-forward peer |
| Universal discovery and NAT traversal | Not implemented |
| WebRTC | Not used by SOCM |

SOCM's offline mode means the devices can communicate without internet when they share a local Wi-Fi network or hotspot. It does **not** mean two devices on unrelated networks can reach each other without an intermediary. Carrier-grade NAT and firewalls can block inbound connections. A direct cellular TCP API cannot bypass those restrictions. The 15 km check is a geographic policy, not a radio-range extension or mesh-routing feature.

There is no persistent offline mailbox/store-and-forward implementation in this release. Messages sent while the recipient is unreachable are not silently queued for later delivery by SOCM.

## QoS, media and protocol documentation

- [QoS 4.11](docs/QOS-4.11.md) — ONX media-feedback routing and live adaptive capture.
- [SOCM Offline Calling](docs/SOCM-OFFLINE-CALLING.md) — native LAN calling, frame format and permissions.
- [SOCM proximity and cellular status](docs/SOCM-PROXIMITY-CELLULAR-STATUS.md) — encrypted location check and direct cellular path limits.
- [Pulse v1](docs/PULSE-V1.md) — shared binary packet codec.
- [SGN/2 protocol](docs/SGN2-PROTOCOL.md) — authenticated session establishment design and protocol details.
- [Media architecture](docs/MEDIA-4.9.md).
- [Security review checklist](docs/SECURITY-REVIEW.md).
- [PulsePath secure discovery design](docs/PULSEPATH-SECURE-DISCOVERY.md) — proposed independent discovery-node architecture; design only, not implemented global discovery.

## Build from source

Requirements: Node.js and npm for TypeScript; Android Studio/Gradle and an Android SDK for Android builds; Xcode for iOS builds.

```bash
npm install
npm run build
npm test
```

The root TypeScript build runs both `tsc -p tsconfig.json` and `tsc -p tsconfig.web.json`. The Web package has no separate `build` script in its package manifest; its source is compiled by the root TypeScript configurations.

For native binaries, use the repository's GitHub Actions workflows and verify each platform job before distributing its artifact. The iOS distribution artifact is a ZIP containing the complete `Synq.xcframework` directory (including `Info.plist` and device/simulator slices). Do not use the inner `Synq.framework` slices as a substitute for the enclosing XCFramework.

## Resource use and security

Synq does not claim zero CPU, RAM, battery or network use. Idle components should be stopped when not in use; active discovery, encryption, message transfer, audio and video consume device resources. The Paper plugin is designed without an idle polling loop or media worker.

Applications are responsible for securely provisioning and storing peer/contact keys, authenticating contact identities, requesting permissions with clear explanations, handling session lifecycle and cleaning up resources. Do not log access tokens, private keys, session keys, plaintext messages or decrypted attachments. The 32-byte SOCM contact/session keys shown in examples are placeholders for keys produced and protected by the host application's key-management design.

**Production checklist:** complete Android and iOS builds; test on physical devices; test Android/iOS interoperation; test reconnects, permission denial and network changes; review key establishment, replay handling and lifecycle cleanup; and obtain an independent security assessment. This README does not certify production readiness.
