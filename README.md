# Synq

**Synq** is a cross-platform communications SDK for building encrypted messaging and real-time audio/video applications across **Web, Android and iOS**. It provides shared TypeScript protocol logic, browser adapters, native platform libraries and a Minecraft Paper integration.

> **Release:** `@luqmaan772/synq-core@4.11.3` and `@luqmaan772/synq-web@4.11.3`.

## Packages and installation

| Package | Platform | Purpose |
|---|---|---|
| `@luqmaan772/synq-core` | TypeScript / shared | Identity primitives, sign-in proofs, BeaconMesh protocol, VoidMesh, TextMesh and VideoMesh session logic |
| `@luqmaan772/synq-web` | Browser | WebSocket transport adapter, WebCrypto encryption, WebCodecs media and browser QoS components |
| `packages/synq-android` | Android | Kotlin APIs, native media pipeline and SOCM transport adapter |
| `packages/synq-ios` | iOS | Swift APIs, native media pipeline and SOCM transport adapter |
| `packages/synq-paper` | Minecraft Paper | Paper server integration |

Install the published JavaScript packages at the matching release:

```bash
npm install @luqmaan772/synq-core@4.11.3 @luqmaan772/synq-web@4.11.3
```

For a custom platform adapter that only needs the shared protocol:

```bash
npm install @luqmaan772/synq-core@4.11.3
```

The Web package depends on the matching Core release. Keep both package versions aligned.

## What's included in 4.11.3

### Synq Identity and sign-in proofs

The Core package includes identity creation and cryptographic primitives:

- Ed25519 signing identity and X25519 key-agreement identity.
- Byte signing and signature verification.
- Session-key derivation and sealed-message helpers.
- Challenge-based sign-in proofs bound to an audience and short-lived nonce.
- Proof verification for signature, account binding, audience and expiry.

The application integrating Synq must issue challenges, bind identities to its own account records and atomically consume each nonce to prevent replay. These primitives are not a hosted account service, email/password authentication, inbox verification or account-recovery system.

### BeaconMesh — identity discovery

BeaconMesh adds a signed, expiring device-discovery protocol:

- Publish signed device reachability records.
- Look up devices using application-provided lookup tokens.
- Verify returned records against previously pinned contact keys.
- Track record sequence and expiry to reject stale or invalid records.
- Query multiple HTTPS community directory nodes through the Web adapter.

The Core contains the protocol/client logic; the Web package contains the HTTP directory adapter. **A public global BeaconMesh network is not bundled or deployed by the npm packages.** Operators must run compatible directory nodes and applications must configure reachable nodes. A successful directory lookup only returns discovery information; it does not establish a working media connection.

Email-derived lookup hashes can be enumerable and should not be treated as private identifiers. A self-signed identity invitation does not prove control of an email address. Verify contact identity keys through a trusted enrollment or out-of-band process before pinning them.

### VoidMesh — binary transport and encrypted sessions

- Versioned VMSH frames with validated frame types, sequence numbers, peer identifiers and payload lengths.
- Maximum frame payload of 2 MiB.
- Encrypted session send/receive through a host-provided cipher.
- Acknowledgements, duplicate-acknowledgement handling and bounded retry queues.
- Text, call-control and media frame support over a host-provided byte transport.

VoidMesh is a protocol/session layer. It does not automatically provide a public relay, hosted endpoint, universal NAT traversal or a globally reachable network.

### TextMesh — messaging

- Text-message envelopes carried over VoidMesh.
- Message identifiers and acknowledgement handling.
- Bounded pending-message queues and explicit retry.
- Shared TypeScript implementation plus native Android and iOS SOCM session adapters.
- SGN AES-GCM protection in the native SOCM messaging path.

The SDK transport does not automatically provide durable chat history, store-and-forward delivery, mailbox synchronization or guaranteed delivery while a recipient is offline. Those require application storage and a reachable delivery path.

### VideoMesh — voice and video call sessions

- Call offer, answer, reject and hang-up control flow.
- Audio/video media-frame routing over VoidMesh.
- Browser media engine using WebCodecs where supported.
- Native Android and iOS call-session APIs and platform codec integration.
- Encrypted control/media framing and QoS feedback components.

VideoMesh supplies call/session components, not a finished calling application. Applications must implement call UI, microphone/camera permissions, device selection and lifecycle handling. Codec support and performance vary by device and browser.

## Platform transport support

### Web

The `@luqmaan772/synq-web` package provides:

- `VoidMeshWebSocketLink` for binary VMSH frames over a compatible, reachable WebSocket endpoint.
- `VoidMeshWebCryptoCipher` using WebCrypto AES-GCM with application-authenticated key material.
- WebCodecs-based media components where supported by the browser.
- `BeaconMeshHttpDirectory` for querying configured HTTPS directory nodes.

Browsers cannot open arbitrary native TCP/UDP listening sockets. The WebSocket adapter requires a compatible endpoint; it does not create a server or make a browser directly reachable.

### Android

The `packages/synq-android` source provides Kotlin APIs, native media integration and `VoidMeshSOCMAdapter`. The adapter carries VMSH frames over an established SOCM direct TCP connection. Larger frames are segmented into bounded SOCM records and reassembled by the adapter.

The host Android application remains responsible for permissions, connection establishment, background execution policy, notifications and application-level identity enrollment.

### iOS

The `packages/synq-ios` source provides Swift APIs, native media integration and `VoidMeshSOCMAdapter` for carrying VMSH frames over an established SOCM direct TCP connection.

The host iOS application remains responsible for permissions, connection establishment, background execution policy, notifications and application-level identity enrollment.

Native transport adapters do not by themselves guarantee that a device is reachable from every carrier or network. BeaconMesh's HTTPS directory adapter is currently in the Web package; do not assume native BeaconMesh client parity unless your application supplies and tests a compatible adapter.

## Quick start — Web / TypeScript

Install the packages:

```bash
npm install @luqmaan772/synq-core@4.11.3 @luqmaan772/synq-web@4.11.3
```

Import the package entry points:

```ts
import * as SynqCore from "@luqmaan772/synq-core";
import * as SynqWeb from "@luqmaan772/synq-web";

console.log(Object.keys(SynqCore), Object.keys(SynqWeb));
```

The Core package accepts host-provided transport and cryptographic dependencies where platform-specific setup is required. Create identities, authenticate contact keys and establish a supported transport before opening a session. Consult the source packages and their declarations for the exact exported APIs.

## Offline operation and network limits

Synq can communicate without internet access when devices have a working direct network path, such as the same Wi-Fi network or hotspot, and the selected platform transport is available.

Offline does not mean that arbitrary devices on separate, disconnected networks can reach one another. Direct connections may be blocked by NAT, carrier-grade NAT, firewalls, mobile background restrictions or browser networking limits. Global discovery also requires reachable directory nodes. Discovery cannot deliver messages or media to a device that has no reachable communication path.

Synq does not currently promise universal NAT traversal, a bundled relay network, guaranteed background incoming calls or guaranteed delivery to unreachable devices.

## Security model

- Synq Identity provides Ed25519 signing and X25519 key-agreement primitives.
- Sign-in proofs and BeaconMesh records are signed and time-bounded.
- VoidMesh sessions use a host-provided `VoidMeshCipher`.
- The Web package includes an AES-GCM WebCrypto adapter.
- Native SOCM messaging and call-control paths use SGN AES-GCM.
- Applications are responsible for identity enrollment, peer authentication, key verification, key rotation, secure key storage, authorization and nonce consumption.

Encryption does not by itself prove who controls an identity or email address. Authenticate and pin peer keys before trusting a connection. Have the complete application and protocol reviewed before handling sensitive communications.

## Build and test from source

Requirements: Node.js and npm. Native builds additionally require the relevant Android or Apple toolchains.

```bash
npm ci
npm run build
npm test
```

Native build workflows are in `.github/workflows/`. Check the workflow files for their exact toolchains and targets.

## Implementation status and limitations

The repository includes shared identity and sign-in proof primitives, BeaconMesh discovery protocol/client logic, VoidMesh framing/session logic, TextMesh messaging components, VideoMesh call-control/media components, browser WebSocket/WebCrypto adapters and native Android/iOS SOCM transport adapters.

Do not assume the following are included or guaranteed:

- A hosted account service, email inbox verification or account recovery.
- A deployed public BeaconMesh directory network.
- Native Android/iOS BeaconMesh directory adapters.
- Universal Android, iOS and Web interoperability across every device and network.
- Universal NAT traversal or a bundled relay service.
- Delivery to peers that are offline or unreachable.
- Persistent offline message queues or mailbox synchronization.
- Guaranteed background incoming calls on mobile.
- A complete end-user messaging/calling interface.
- Independent security certification or production-readiness approval.

Test interoperability on the actual devices, operating-system versions, codecs and network paths your application intends to support before release.

## Contributing

Issues and pull requests are welcome. Include the platform, runtime version, transport type, reproducible steps and relevant test output when reporting a problem.
