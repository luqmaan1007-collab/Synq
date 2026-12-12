# Synq VoidMesh — Direct Peer Protocol

**Status: first TypeScript protocol slice implemented; full cross-platform transport is not complete.**

VoidMesh is Synq's serverless-first direct peer transport. It is designed to operate without a Synq-hosted URL, HTTPS endpoint, VPS, relay, or always-on Synq server. The first implementation adds a bounded binary frame codec and an encrypted direct-link messaging session in `packages/synq-core/src/voidmesh.ts`.

## Implemented in this branch

- VMSH v1 binary framing with version, frame type, sequence number, sender/recipient IDs and bounded 2 MiB payload.
- Strict frame validation, UTF-8 validation and a 2 MiB maximum payload.
- `VoidMeshDirectLink` adapter contract for an already-established direct connection.
- `VoidMeshCipher` contract requiring the host app to supply authenticated encryption.
- `VoidMeshSession.sendText()` and `receive()` with peer-ID validation.
- Bounded in-memory send queue; no polling loop, URL fetch, HTTP endpoint, relay, or background worker is created by this module.
- Exported from Synq Core.

## Not yet implemented

- Android and iOS VoidMesh adapters and their shared conformance tests.
- Browser transport. Standard browsers cannot open arbitrary TCP or UDP sockets. With the no-WebRTC and no-hosted-signaling constraints, a browser cannot promise direct internet connectivity to native peers. Web support must be limited to a transport the browser can genuinely access, or report unsupported/unreachable.
- Peer discovery beyond local discovery and previously exchanged peer addresses.
- Authenticated identity/contact-card exchange and a reviewed key-agreement protocol.
- Reliable delivery, replay protection, acknowledgements and call/media integration.
- All legacy ONX client implementations and the `server/onx/` service have been removed from the repository.

## Network and offline guarantees

Direct connections work only when a peer address is known and the network permits the connection. NAT, carrier-grade NAT, firewalls, sleep policies and mobile OS background restrictions can prevent reachability. VoidMesh does not bypass those restrictions.

No online recipient or forwarding peer means no delivery until a path becomes available. This implementation does not persist offline messages. It does not claim universal internet calling, zero CPU/RAM use, or production readiness.

## API example

```ts
import { VoidMeshSession, type VoidMeshDirectLink, type VoidMeshCipher } from '@luqmaan772/synq-core';

const link: VoidMeshDirectLink = platformDirectLink; // already connected to the peer
const cipher: VoidMeshCipher = applicationSessionCipher; // authenticated encryption
const session = new VoidMeshSession({
  localPeerId: 'device-a',
  link,
  cipher,
  onMessage: (text, id) => renderMessage(text, id)
});

await session.sendText('Hello directly over VoidMesh');
```

The link adapter must frame incoming bytes and call `session.receive(bytes)`. Never send plaintext private messages through an unauthenticated link.

## Next implementation stages

1. Port the frame codec and tests to Kotlin and Swift.
2. Connect those codecs to native direct TCP transports with authenticated peer sessions.
3. Implement VoidMesh-native messaging, attachment, signaling and voice/media protocols; the removed legacy APIs are not available as fallbacks.
4. Implement a truthful browser capability adapter without WebRTC or hosted endpoints.
5. Add cross-platform interoperability tests, resource benchmarks and an independent security review.
