# Synq — Cross-platform communications SDK

Synq is a communications SDK with a shared TypeScript core, browser utilities, native Android and iOS libraries, and a Minecraft Paper integration.

**Current source version: 4.11.0**

Published npm packages:
- Core: [`@luqmaan772/synq-core`](https://www.npmjs.com/package/@luqmaan772/synq-core)
- Web: [`@luqmaan772/synq-web`](https://www.npmjs.com/package/@luqmaan772/synq-web)

## Repository layout

| Component | Source | Purpose |
|---|---|---|
| TypeScript Core | `packages/synq-core` | Shared protocol and cryptographic primitives |
| Web SDK | `packages/synq-web` | Browser media and QoS utilities |
| Android SDK | `packages/synq-android` | Kotlin library and native SOCM prototype |
| iOS SDK | `packages/synq-ios` | Swift library and native SOCM prototype |
| Minecraft Paper | `integrations/minecraft-paper` | Local player identity and chat integration |
| Documentation | `docs/` | Protocol and platform documentation |

## VoidMesh

VoidMesh is the new direct-peer protocol direction. The current TypeScript core includes:

- VMSH v1 binary frame encoding and decoding.
- A maximum frame payload of **2 MiB (2,097,152 bytes)**.
- Bounded peer identifiers and strict frame-length validation.
- A direct-link session interface that requires an already-connected peer link.
- An authenticated-encryption interface supplied by the host application.
- A bounded in-memory send queue.

VoidMesh does not create an HTTP endpoint, URL, hosted relay, polling loop, or background worker. It does not use WebRTC.

**Important implementation status:** the TypeScript framing and direct-link session primitives are implemented. Android, iOS and browser VoidMesh transport adapters, peer discovery, reliable delivery, key agreement, and call/media integration are not yet complete. A direct link must already exist and be reachable. NAT, carrier-grade NAT, firewalls, browser restrictions and mobile background limits can prevent direct connections. VoidMesh does not promise universal internet reachability or offline delivery to an unreachable peer.

Example:

```ts
import {
  VoidMeshSession,
  type VoidMeshDirectLink,
  type VoidMeshCipher
} from "@luqmaan772/synq-core";

declare const connectedLink: VoidMeshDirectLink;
declare const authenticatedCipher: VoidMeshCipher;

const session = new VoidMeshSession({
  localPeerId: "device-a",
  link: connectedLink,
  cipher: authenticatedCipher,
  onMessage: (text, id) => {
    console.log("Message:", id, text);
  }
});

await session.sendText("Hello over a connected VoidMesh link");
```

The host must deliver received frame bytes to `session.receive(bytes)`. Do not use an unauthenticated cipher or send private plaintext over an untrusted link.

## Native SOCM prototype

Android and iOS also contain the separate SOCM local-network prototype. It discovers peers on a shared local network and uses direct native sockets. It is not the VoidMesh internet transport and does not provide universal cross-network discovery or NAT traversal.

## Web media and QoS

The Web package exports browser media primitives and adaptive QoS helpers. Media encoding requires browser support and user-granted device permissions. These utilities do not themselves establish a peer connection or provide a hosted signaling service.

## Build and test

Run from the repository root:

```bash
npm ci
npm run build
npm test
```

Android and iOS builds are separate native workflows. A successful TypeScript build does not certify native compilation, device interoperability, network reachability, or production security. Test on real devices and complete an independent security review before production use.

## ONX removal

The legacy ONX HTTP/WebSocket client implementations and the `server/onx/` service have been removed. The old ONX APIs are not part of this release. VoidMesh is not yet a feature-complete replacement for every legacy messaging and calling path.
