# Synq VoidMesh — Serverless Peer-to-Peer Architecture Proposal

**Status: partially prototyped. Pulse v1 framing now exists in TypeScript, Kotlin and Swift, and Web has a host-candidate-only WebRTC adapter. The complete VoidMesh architecture is not implemented or production-ready.**

VoidMesh is a proposed serverless architecture for Synq messaging, voice/video calls and multilayer data transport. Its goal is to let participating devices communicate directly without asking users to configure an ONX address, HTTPS endpoint, VPS or centrally hosted Synq server.

This document deliberately separates the proposed design from the legacy relay-based code still present in the repository.

## 1. Design goals

- No mandatory central Synq application server.
- Direct peer-to-peer communication whenever the two peers' networks permit it.
- A shared protocol model for Web, Android, iOS, games and other clients.
- Independent layers so text messaging can work without starting audio/video components.
- No always-on media engine when the application is idle.
- End-to-end encryption, authenticated peer identity and replay protection.
- Explicit limits on discovery, retries, buffers and cached messages.

## 2. Multilayer protocol

| Layer | Proposed component | Responsibility |
|---|---|---|
| L0 | Identity | Stable peer identity, device keys, trust and revocation |
| L1 | Discovery | Find peers through local discovery, previously known peers and optional peer exchange |
| L2 | Link | Negotiate a direct reachable path between two devices |
| L3 | Secure channel | Authenticate peers, derive session keys, encrypt and prevent replay |
| L4 | Multipath | Select among available direct paths and switch when a path fails |
| L5 | Reliability | Sequence numbers, acknowledgements, bounded retransmission and congestion control |
| L6 | Message | Text, metadata, attachments, delivery receipts and expiry |
| L7 | Media | Voice/video frames, jitter buffer, loss recovery and adaptive bitrate |
| L8 | Application | Public SDK APIs, UI integration and game adapters |

Layers are activated on demand. A text-only session should not initialize camera, microphone, video codecs or GPU media processing.

## 3. Peer identity and addressing

A peer address is a cryptographic identity, not a server URL. Proposed printable form:

```text
synq:peer:<base32-public-key-fingerprint>
```

The fingerprint identifies a peer; it is not a guarantee that the peer is online or currently reachable. A device may have multiple temporary network paths, all associated with the same peer identity.

The protocol must verify the peer's public-key proof before accepting a session. Human-readable usernames are directory labels, not cryptographic identities.

## 4. Discovery without a central server

Discovery is proposed as a combination of:

1. Local-network discovery when peers share a LAN.
2. Previously exchanged peer contact cards.
3. Peer exchange: a known, trusted online peer can introduce another peer's signed contact card.
4. Optional user-controlled bootstrap peers, which are ordinary participating devices rather than a required Synq-operated service.

A completely new device with no contact card, no local peer and no bootstrap information cannot magically discover every device on the internet. This is a fundamental discovery constraint, not an implementation detail.

## 5. Direct connection and network limitations

The preferred path is a direct authenticated device-to-device connection. The link layer can attempt supported direct paths and retain more than one candidate path for failover.

Some networks block inbound traffic or use carrier-grade NAT. Two devices behind incompatible network configurations may not be able to establish a direct connection. If no direct path exists and no participating peer can forward traffic, the connection fails. VoidMesh must report this clearly rather than pretending that a call connected.

A serverless-first design can avoid mandatory infrastructure, but it cannot promise universal reachability across every carrier, firewall and Wi-Fi network without some reachable intermediary or relay path.

## 6. Messaging and multilayer forwarding

Messages carry a signed envelope with:

- Unique message identifier.
- Sender and recipient peer identities.
- Creation and expiry times.
- Sequence number.
- Hop budget and loop-prevention identifier.
- Encrypted payload.
- Delivery and acknowledgement state.

A participating device may optionally store and forward an encrypted envelope for a trusted peer. Forwarding is opt-in, quota-limited and expiry-bounded. The forwarding device cannot read the end-to-end encrypted payload.

If every recipient and every eligible forwarding peer is offline, delivery waits. No protocol can deliver a message to an entirely disconnected device without some online device retaining and later forwarding it.

## 7. Voice and video

Calls use a separate media layer. It is started only after peer authentication and call acceptance. Audio and video packets use sequence numbers, timestamps, bounded jitter buffers, congestion control, loss recovery and adaptive bitrate.

The media layer must release microphone, camera, codec and network resources when a call ends or is interrupted. Video may use hardware acceleration where supported. Text messaging must not start video codecs or GPU work.

## 8. Resource model

VoidMesh cannot honestly promise zero CPU or RAM. Active networking, encryption, discovery, buffering and media encoding require computation and memory.

The engineering target is:

- Idle: no background polling loop, no active camera/microphone, no media buffers.
- Text-only: small bounded message queues; no GPU requirement.
- Voice: bounded audio buffers and codec resources only during a call.
- Video: camera and video codec resources only when video is enabled.
- Discovery: user/session-triggered, rate-limited and stopped when no longer needed.
- Forwarding: explicit opt-in, storage quotas, expiry and battery-aware scheduling.

No numerical RAM, CPU or battery claims should be published until measured on representative Android, iOS and Web devices.

## 9. Browser, Android and iOS adapters

The protocol model is shared, but transport adapters are platform-specific.

- Android and iOS can implement native socket transports subject to OS permissions and background execution rules.
- Browsers do not expose arbitrary raw UDP sockets. The Web adapter must use browser-supported peer-connection capabilities and document their signaling and reachability constraints. It must not claim to be equivalent to native transport until tested.
- Game adapters must not block a game simulation or UI thread.

## 10. Proposed API shape

The following is a conceptual API sketch only. It is not present in the current SDK and will not compile until implemented:

```kotlin
val synq = SynqVoidMesh.create(
    identity = SynqIdentity.loadOrCreate(),
    profile = SynqProfile.PEER_TO_PEER
)

synq.messages.send(
    recipient = peerId,
    content = SynqContent.Text("Hello")
)

synq.calls.start(peerId)
```

Equivalent TypeScript and Swift APIs should use the same wire protocol and identity model.

## 11. Security requirements

- End-to-end authenticated encryption.
- Forward secrecy and key rotation.
- Replay protection and strict packet expiry.
- Peer identity verification and revocation.
- Bounded packet sizes, queues, hop counts and retransmissions.
- Rate limits and abuse controls.
- No trust in unsigned peer introductions.
- No plaintext private message logging.
- Explicit user consent for microphone, camera and forwarding.

## 12. Implementation plan

1. Specify the peer identity format and signed contact cards.
2. Implement and test a native direct-link prototype on Android and iOS.
3. Specify the secure channel and replay-protected packet format.
4. Implement text messaging, acknowledgements and bounded queues.
5. Add optional peer forwarding and multipath behavior.
6. Implement audio calls, then video calls.
7. Design a browser adapter with its actual browser networking constraints.
8. Add shared conformance tests across Web, Android and iOS.
9. Benchmark idle, text, voice and video resource use on real devices.
10. Complete an independent security review before production claims.

## 13. Implemented first slice: Synq Pulse v1

The repository now contains `docs/PULSE-V1.md`, a shared 18-byte-header binary frame codec in TypeScript/Kotlin/Swift, TypeScript conformance tests, and `SynqPulseWebPeer` for browser data channels. Web peers exchange SDP offer/answer strings manually; the adapter configures no STUN or TURN servers. This is a working first transport prototype for networks where host candidates can reach each other, not a global discovery or NAT-traversal solution. The packet codec does not encrypt or authenticate payloads; use the existing SGN handshake and authenticated encryption before sending private content. Native Android/iOS direct socket transports, reliable delivery, discovery and full media integration remain future work.

## 14. Relationship to existing code

The repository currently contains legacy ONX relay code and platform-specific relay clients. Those files are not VoidMesh. This proposal does not magically convert them into a serverless protocol. They must be replaced or isolated behind compatibility modules as the new layers are implemented and tested.

Until then, do not advertise the current AAR or XCFramework as serverless VoidMesh, universal direct calling, zero-resource, or production-ready.
