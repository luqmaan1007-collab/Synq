# Synq

Synq is a cross-platform communications SDK with a TypeScript core, browser SDK, native Android and iOS libraries, and a Minecraft Paper integration. The repository contains encrypted protocol primitives, direct-peer transport prototypes, media codecs and QoS components.

## Packages

| Package | Path | Purpose |
|---|---|---|
| Core npm SDK | `packages/synq-core` | Identity, key vault, SGN encryption, VoidMesh, TextMesh and VideoMesh |
| Browser SDK | `packages/synq-web` | Browser WebSocket adapter, WebCodecs Opus/H.264, media and QoS |
| Android | `packages/synq-android` | Kotlin library, native media pipeline and SOCM/VoidMesh direct transport adapter |
| iOS | `packages/synq-ios` | Swift library, native media pipeline and SOCM/VoidMesh direct transport adapter |
| Paper plugin | `packages/synq-paper` | Minecraft Paper integration |

## Protocols

### VoidMesh

VoidMesh v1 is the direct-peer binary protocol. It validates protocol version, frame type, sequence number, sender/recipient IDs and payload length. The maximum frame payload is 2 MiB. The session supports encrypted text, acknowledgements, explicit retry, call control and media frames over a host-provided direct byte link.

VoidMesh does not create a hosted endpoint, relay, mailbox, rendezvous server or background polling service. The host must provide a reachable peer link and an authenticated encryption key.

### TextMesh

TextMesh provides text messaging over VoidMesh. TypeScript uses the supplied AEAD cipher; Android and iOS provide native TextMeshSOCMSession implementations using SGN AES-GCM. Messages have IDs and acknowledgements, with bounded pending queues and explicit retry. Persistent offline storage is a host-app responsibility.

### VideoMesh

VideoMesh provides call offer/answer/hangup state and routes encrypted audio/video media frames over VoidMesh. The Web SDK includes a WebCodecs VideoMesh engine; Android and iOS provide native Opus/H.264 call sessions with listen, accept, reject and hangup methods. Native call signaling and QoS feedback are SGN-sealed; media fragments are SGN-sealed before VMSH transport.

### Platform transports

- **Android/iOS:** `VoidMeshSOCMAdapter` carries complete VMSH frames over the existing SOCM direct TCP connection. It segments larger frames into bounded SOCM records. SOCM provides local-network discovery and its existing peer-approval policy.
- **Browser:** `VoidMeshWebSocketLink` connects to a reachable peer WebSocket endpoint and passes binary VMSH frames. `VoidMeshWebCryptoCipher` supplies AES-GCM encryption using a key already authenticated by the application.

A browser cannot listen on arbitrary TCP/UDP ports. The browser WebSocket adapter therefore requires a compatible remote endpoint; it does not make a browser directly reachable or create a native WebSocket server.

## Offline and reachability limits

Offline communication requires a working local network path, such as both devices on the same Wi-Fi network or hotspot. Android/iOS SOCM discovery is local-network based and applies its configured proximity approval. A direct cellular connection additionally requires a known reachable host and port.

NAT, carrier-grade NAT, firewalls, mobile sleep policies and browser restrictions can prevent direct connections. Synq does not bypass them. A device on an unrelated network cannot be reached while both devices are offline. There is no universal offline internet calling or guaranteed delivery to unreachable recipients.

## Security model

VoidMesh requires a host-provided `VoidMeshCipher`. The browser SDK includes AES-256-GCM using an already-authenticated `CryptoKey`. Key agreement, contact identity verification, secure key rotation and durable message storage must be implemented by the host application. Local discovery and SOCM peer approval are not substitutes for cryptographic identity verification.

## Build and test

```bash
npm ci
npm run build
npm test
```

Android and iOS build workflows are under `.github/workflows/native-builds.yml`. Validate real-device microphone/camera permissions, codec availability, local-network discovery, reconnection and battery use before production release.

## Current implementation status

VoidMesh framing and session logic, TextMesh messaging, VideoMesh call control, the browser WebSocket adapter and native SOCM byte adapters are present in this branch. Full Android↔iOS↔Web end-to-end interoperability, platform-specific WebSocket server support, call UI, offline mailbox persistence, background incoming calls, full replay-window conformance and an independent security review remain outstanding. Do not treat this branch as production-certified.
