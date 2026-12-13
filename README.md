# Synq

**Synq** is a cross-platform communications SDK for building encrypted messaging and real-time audio/video experiences across JavaScript, Android and iOS. The repository contains the TypeScript core, browser adapters, native libraries and a Minecraft Paper integration.

> **Release status:** Both npm packages are published at version `4.11.2`: `@luqmaan772/synq-core@4.11.2` and `@luqmaan772/synq-web@4.11.2`.

## npm packages

| Package | Install | Description |
|---|---|---|
| Core | `@luqmaan772/synq-core` | Shared TypeScript protocol, encryption interfaces, VoidMesh, TextMesh and VideoMesh |
| Web | `@luqmaan772/synq-web` | Browser transport, WebCrypto, WebCodecs media and adaptive QoS |

Install the packages:

```bash
npm install @luqmaan772/synq-core @luqmaan772/synq-web
```

Install only the core package if you are implementing your own platform adapter:

```bash
npm install @luqmaan772/synq-core
```

The browser package declares the matching `@luqmaan772/synq-core` version as a dependency. Keep the two packages on compatible releases when pinning versions.

## Platform packages

| Platform | Source | Main role |
|---|---|---|
| TypeScript core | `packages/synq-core` | Shared protocol and session logic |
| Browser | `packages/synq-web` | WebSocket transport adapter, WebCrypto and WebCodecs |
| Android | `packages/synq-android` | Kotlin APIs, native media pipeline and SOCM transport adapter |
| iOS | `packages/synq-ios` | Swift APIs, native media pipeline and SOCM transport adapter |
| Minecraft Paper | `packages/synq-paper` | Paper server integration |

## Main features

### VoidMesh — binary transport protocol

- Versioned VMSH frames with validated frame types, sequence numbers, peer identifiers and payload lengths.
- Maximum frame payload of 2 MiB.
- Encrypted session send/receive, acknowledgements and bounded retry handling.
- Text, call-control and media frame support over a host-provided byte transport.
- Duplicate-acknowledgement handling and bounded media retransmission support.

VoidMesh is a protocol and session layer. It does not itself provide a public relay or hosted media endpoint. BeaconMesh now provides signed discovery records and a multi-node directory client; a reachable community-node network and direct-path negotiation are still required for global calls.

### TextMesh — messaging

- Text message envelopes carried over VoidMesh.
- Message identifiers and acknowledgement handling.
- Bounded pending-message queues and explicit retry.
- TypeScript implementation plus native Android and iOS SOCM session adapters.
- SGN AES-GCM protection in the native SOCM messaging path.

Durable message history, store-and-forward delivery and offline mailbox synchronization belong to the host application and are not provided automatically by the transport.

### VideoMesh — audio/video calls

- Call offer, answer, reject and hang-up control flow.
- Audio/video media frame routing over VoidMesh.
- Browser media engine using WebCodecs where supported by the browser.
- Native Android and iOS call-session APIs and platform codec integration.
- Encrypted control and media framing, with QoS feedback components.

Codec availability and browser support vary by device and runtime. Applications still need to build their own call UI, permission handling and lifecycle management.

### Transport adapters

- **Android and iOS:** `VoidMeshSOCMAdapter` carries VMSH frames over the existing SOCM direct TCP connection. Larger frames are segmented into bounded SOCM records and reassembled by the adapter.
- **Web:** `VoidMeshWebSocketLink` sends and receives binary VMSH frames through a reachable compatible WebSocket endpoint.
- **Web encryption:** `VoidMeshWebCryptoCipher` uses WebCrypto AES-GCM with a key that the application has already authenticated.

Browsers cannot open arbitrary native TCP/UDP listening sockets. The WebSocket adapter therefore needs a compatible endpoint; it does not create a WebSocket server or make a browser directly reachable.

## Quick start

Install the packages:

```bash
npm install @luqmaan772/synq-core @luqmaan772/synq-web
```

Import the APIs from the package entry points:

```ts
import * as SynqCore from "@luqmaan772/synq-core";
import * as SynqWeb from "@luqmaan772/synq-web";

// Explore the exported types and constructors from your editor's
// TypeScript autocomplete or the package declaration files.
console.log(Object.keys(SynqCore), Object.keys(SynqWeb));
```

The core deliberately accepts host-provided transport and cryptographic dependencies where platform-specific setup is required. Create and authenticate peer identities and encryption keys in your application before establishing a session. See the source packages and documentation in this repository for platform-specific setup.

## Offline operation and network limits

Synq can communicate without internet access when devices have a working direct network path, for example on the same Wi-Fi network or hotspot, and the selected platform transport is available.

This does **not** mean that arbitrary devices on different offline networks can call one another. Direct connections may be blocked by NAT, carrier-grade NAT, firewalls, mobile operating-system background restrictions or browser networking limits. A reachable peer endpoint and compatible transport are required. Synq does not currently provide universal NAT traversal, global discovery, a relay network or guaranteed delivery to unreachable devices.

## Security model

- Synq Identity provides Ed25519 signing and X25519 key agreement primitives. Challenge-based Synq sign-in proofs and signed BeaconMesh discovery records are available in the core.\n- BeaconMesh directory lookups disclose request metadata to the selected node operators; email-derived hashes are enumerable.\n- VoidMesh sessions use a host-provided `VoidMeshCipher`.
- The browser package includes an AES-GCM WebCrypto adapter.
- Native SOCM messaging and call-control paths use SGN AES-GCM.
- Applications remain responsible for secure identity enrollment, peer authentication, key agreement, key rotation, secure key storage and authorization.

Encryption primitives do not by themselves establish who a peer is. Verify peer identity and authenticate key material before trusting a connection. Have the complete application and protocol reviewed before handling sensitive communications.

## Build and test from source

Requirements: Node.js and npm. Native builds additionally require the relevant Android or Apple toolchains.

```bash
npm ci
npm run build
npm test
```

The native build workflows are in `.github/workflows/`. Check the workflow files for the exact toolchain and build targets.

## Implementation status and limitations

The repository includes VoidMesh framing/session logic, TextMesh messaging, VideoMesh call-control/media components, browser WebSocket/WebCrypto adapters and native SOCM transport adapters.

The following should not be assumed to be complete or guaranteed by the SDK:

- Universal Android, iOS and Web interoperability across every device and network.
- Global peer discovery, NAT traversal or a relay service.
- Delivery to peers that are offline or unreachable.
- Persistent offline message queues or mailbox synchronization.
- Guaranteed background incoming calls on mobile.
- A complete end-user messaging/calling interface.
- Independent security certification or production-readiness approval.

Test interoperability on the actual devices, operating-system versions, codecs and network paths your application intends to support before release.

## Contributing

Issues and pull requests are welcome. Include the platform, runtime version, transport type, reproducible steps and relevant test output when reporting a problem.

## BeaconMesh and Synq Identity sign-in

`@luqmaan772/synq-core` exports challenge-based identity sign-in and BeaconMesh v1:

- `createSynqAuthChallenge` creates a short-lived audience-bound nonce.
- `createSynqAuthProof` signs that challenge with the local Synq Identity.
- `verifySynqAuthProof` verifies the signature, account binding, audience and expiry. The relying party must atomically consume each nonce to prevent replay.
- `BeaconMesh` publishes signed, expiring device reachability records and verifies returned records against pinned contact keys.
- `BeaconMeshHttpDirectory` in `@luqmaan772/synq-web` queries multiple HTTPS community nodes and requires a majority for publish success.

Example:

```ts
import { createIdentity, BeaconMesh, MemoryBeaconSequenceStore } from "@luqmaan772/synq-core";
import { BeaconMeshHttpDirectory } from "@luqmaan772/synq-web";

const identity = await createIdentity();
const directory = new BeaconMeshHttpDirectory([
  "https://community-beacon.example"
]);
const discovery = new BeaconMesh(identity, directory, new MemoryBeaconSequenceStore());
const token = await BeaconMesh.emailLookupToken("contact@example.com");
await discovery.publish([token], [], ["ipv6-tcp", "socm"]);
const matches = await discovery.lookup(token);
```

Replace the example host with independently operated BeaconMesh nodes that implement the documented HTTP routes. No public discovery nodes are bundled. Email-derived lookup hashes are enumerable and are not private identifiers. A signed record does not prove email ownership; verify and pin contact identity keys before trusting them.

The sign-in proof is identity-key authentication, not email/password sign-in. Email inbox verification and account recovery require separate mechanisms.
