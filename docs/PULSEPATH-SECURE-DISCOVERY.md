# Synq PulsePath — Secure Community Discovery and Direct Connectivity

**Status: BeaconMesh signed-record protocol and multi-node client adapter are implemented on `feat/pulsepath-global-discovery`. A production global directory network, reference node service, native direct-path negotiation, and Web-to-native bridge are not yet implemented.**

PulsePath is the proposed connection-establishment layer for Synq. It is intended to help peers discover one another through independently operated community discovery nodes, then establish a direct authenticated connection wherever the networks permit it. Discovery nodes are not Synq-owned infrastructure and must never carry call audio, video, or private message payloads.

PulsePath does not use WebRTC. It must not silently fall back to a hosted media relay.

## 1. Goals and non-goals

Goals:

- Automatic peer lookup for contacts who have explicitly authorized discoverability.
- Community-operated discovery nodes with no single mandatory operator.
- Direct peer-to-peer paths over supported native transports.
- A shared protocol and identity model for Web, Android, and iOS.
- Custom path negotiation and NAT-traversal attempts, without WebRTC.
- End-to-end encryption independent of discovery-node trust.
- No Synq-owned rendezvous service, media server, or mandatory relay.

Non-goals:

- Promising that every carrier, NAT, firewall, or country permits a direct connection.
- Treating a peer ID as a network address.
- Letting discovery nodes decrypt messages, access call media, or impersonate peers.
- Sending private content through discovery nodes.
- Claiming that ordinary browsers can open arbitrary UDP/TCP sockets.

## 2. Roles and trust boundaries

### Peer device
Each installation owns a long-term identity key and one or more device keys. Private keys remain on the device and should be protected by the platform keystore/keychain where available.

### Community discovery node
A node is an untrusted directory/rendezvous helper. It can publish, retrieve, and exchange short-lived signed reachability records. It cannot authorize a peer identity, modify a signed record, or decrypt end-to-end content.

Node operators may observe connection metadata such as source IP address, request timing, and queried opaque tokens. The protocol must disclose this privacy limitation and minimize retained metadata.

### Contact trust
A contact is trusted only after the user has verified or explicitly accepted the contact identity. A username, phone number, node response, or unsigned introduction is not proof of identity.

## 3. Identity and signed contact records

- Use established, audited cryptographic libraries and standard primitives; do not invent a cipher or signature scheme.
- Peer identity is bound to a public-key fingerprint.
- Reachability records are signed by the peer device key and include protocol version, device-key identifier, supported transport capabilities, ephemeral candidate data, creation time, expiry, and a monotonically increasing record sequence.
- Nodes store only short-lived records and reject expired, malformed, oversized, or invalidly signed records.
- A record is accepted only after signature verification against a contact identity already trusted by the receiving user.
- Device-key rotation and revocation must be authenticated by the identity key or a previously trusted recovery mechanism.
- Records must not contain precise GPS coordinates, contact lists, message content, or long-lived private network history.

Candidate addresses are hints, not identity. Every connection must independently authenticate the remote peer.

## 4. Privacy-preserving discovery

The discovery protocol should avoid uploading usernames, phone numbers, or raw contact lists.

Proposed flow:

1. The app derives a per-contact opaque lookup token from a shared contact secret using HKDF-SHA-256 with domain separation. The secret never leaves the peer devices.
2. The app queries more than one independently selected community node using the opaque token.
3. A node returns only signed, unexpired reachability records.
4. The client verifies signatures, expiry, sequence numbers, and contact binding locally.
5. The client compares responses from multiple nodes where available and ignores unsigned or conflicting records.
6. The app applies local privacy settings, block lists, and user consent before attempting a connection.

Opaque tokens reduce casual disclosure but do not make queries untraceable. Nodes can still correlate requests by source IP, timing, and repeated token use. Use short token epochs, request padding where practical, rate limits, and minimal node logs. Do not promise anonymity.

Discovery should support multiple node operators and user-selected node lists. A node must not be able to silently become the sole authority for a contact's identity.

## 5. Direct path negotiation (no WebRTC)

After discovery, peers exchange signed connection offers and attempt supported direct paths:

- Native IPv6 direct sockets when both peers have reachable IPv6 connectivity.
- Native UDP hole-punching attempts where both network configurations support them.
- Native TCP direct connection attempts where appropriate.
- Parallel candidate checks with strict timeouts, bounded retries, and rate limits.
- Path validation and authenticated session establishment before any application payload is accepted.
- Multipath or path switching only after each candidate path is authenticated.

Use standard socket APIs and audited cryptographic libraries. Do not describe this as bypassing carrier controls. NAT traversal is cooperative path establishment; some NATs and firewalls will still block it.

Discovery nodes exchange candidate information only. They do not forward media or message payloads. If no direct path succeeds, the app must report that no direct route is available. Any future optional forwarding mode must be separately named, opt-in, end-to-end encrypted, and clearly disclosed; it is not part of this design's no-relay mode.

## 6. Web, Android, and iOS

The wire protocol, identity model, signed records, replay protection, and application message format must be shared across all platforms.

- Android and iOS native SDKs can use platform socket APIs for supported direct paths.
- A Web app running inside a Synq native wrapper can call the Android/iOS native transport through a narrow, authenticated bridge. The Web UI remains shared while the native layer owns socket access.
- A normal browser tab cannot open arbitrary raw UDP sockets or force a cellular interface. Without WebRTC, a plain browser cannot implement the same direct UDP hole-punching path as native apps.
- Do not silently use WebRTC, a hosted relay, or a Synq server as a fallback.
- A plain-browser compatibility mode may use only explicitly supported browser transports and must clearly state its different reachability limitations.
- Cross-platform compatibility requires shared protocol test vectors and real-device tests for WebView-to-native, Android-to-iOS, iOS-to-Android, and supported browser combinations.

## 7. Secure session establishment

Discovery is not authentication. Before accepting messages or media:

1. Verify the signed peer identity and device-key binding.
2. Perform an authenticated ephemeral key agreement using an established protocol/library.
3. Derive separate keys for each direction and purpose using HKDF with explicit domain separation.
4. Encrypt and authenticate every frame using a vetted AEAD implementation.
5. Enforce unique nonces, sequence numbers, replay windows, message expiry, and strict maximum frame sizes.
6. Rotate session keys and discard ephemeral secrets when the session ends.
7. Reject downgrade attempts, unknown protocol versions, malformed frames, and unauthenticated control messages.

Prefer an audited handshake such as Noise with a reviewed pattern and pinned identity keys rather than designing a new handshake from scratch. Existing SGN primitives must receive an independent review before being treated as production-grade.

## 8. Node security and abuse resistance

- Nodes must not possess peer private keys or shared contact secrets.
- All node-client traffic must use authenticated transport security.
- Node responses are untrusted until their peer signatures are verified.
- Apply per-source and per-token rate limits, bounded request sizes, quotas, expiry, and abuse reporting.
- Prevent replay and stale-record substitution with signed sequence numbers and short expiries.
- Support node rotation, removal, and operator transparency.
- Do not let a node revoke identities or alter a contact's trust state.
- Keep logs minimal and define a short, documented retention period.
- A malicious node may censor, delay, or omit discovery results. Multiple independent nodes reduce this availability risk but do not eliminate it.
- Security review must include malicious-node, Sybil, replay, enumeration, traffic-correlation, denial-of-service, and key-compromise scenarios.

## 9. Offline mode versus global discovery

Community discovery requires a network connection to query nodes. It is not offline discovery.

SOCM local/offline proximity mode remains separate. It can discover peers over supported nearby transports without global internet discovery. Global PulsePath discovery can help locate a peer over the internet, but it cannot make two disconnected devices communicate. Offline store-and-forward requires an online, opted-in participating device and is a separate feature.

## 10. Implementation sequence and acceptance criteria

1. Specify and review identity keys, device-key rotation, revocation, and signed record formats.
2. Build a node protocol and reference community-node implementation with no media/message relay endpoints.
3. Add client-side multi-node discovery and signed-record verification.
4. Add native direct IPv6 and UDP/TCP candidate negotiation with bounded retries.
5. Add authenticated session establishment and replay protection using audited primitives.
6. Add the native bridge so a shared Web UI in Android/iOS wrappers can use native transports without WebRTC.
7. Add shared test vectors and cross-platform interoperability tests.
8. Test malicious nodes, stale records, replay, node outages, NAT varieties, IPv6-only networks, mobile carriers, and battery/data usage.
9. Complete independent security review before production claims.

A feature is complete only when it has implementation, automated tests, and documented platform/device test results. A design document or successful compilation is not proof of global connectivity.

## 11. Implemented BeaconMesh v1 client

The TypeScript core now exports `BeaconMesh`, signed reachability records, record verification, lookup-token derivation, and a sequence-store interface. The Web package exports `BeaconMeshHttpDirectory`, which fans publish and lookup requests across independently configured HTTPS directory nodes and requires a majority of configured nodes for publish success.

Implemented behavior:

- Each record is signed by the publishing Synq device identity using the existing Ed25519 identity key.
- Records contain a stable account identifier, device identifier, public identity keys, monotonically increasing sequence, supported transport capabilities, candidate endpoint hints, creation time, and short expiry.
- Clients verify the signature, record lifetime, endpoint bounds, and optional pinned contact key before presenting a result as trusted.
- The HTTP adapter sends discovery metadata only. It does not send TextMesh messages, VideoMesh media, or call payloads to directory nodes.
- Email lookup tokens are SHA-256 hashes of normalized email addresses. They hide the literal address from the request but are enumerable and must not be described as confidential. Prefer random invitation tokens or a reviewed private lookup construction for privacy-sensitive deployments.
- The default sequence store is in-memory. Production clients must supply a persistent, rollback-resistant sequence store; otherwise a restart can reuse a sequence.
- A valid self-signed record proves possession of its signing key, not ownership of an email address or a real-world identity. Contacts remain untrusted until their signing key is explicitly pinned or verified out of band.

The HTTP adapter expects community nodes to implement `PUT /v1/beacon/records?token=...`, `GET /v1/beacon/records?token=...`, and optional `DELETE` with the device identifier. No public nodes or hosted directory are bundled in this repository. A deployment must operate or select reachable community nodes before global lookups can succeed.

## 12. Implemented Synq Identity sign-in proof

The core exports `createSynqAuthChallenge`, `createSynqAuthProof`, `verifySynqAuthProof`, and `getSynqAccountId`. A relying party issues a short-lived random challenge; the device signs the audience-bound challenge with its Synq Identity key. The relying party must atomically consume each nonce after successful verification to prevent replay.

This is cryptographic identity sign-in, not email/password authentication. It does not verify control of an email inbox, deliver email, provide account recovery, or replace a relying party's nonce store. Email verification requires an actual email-delivery and verification mechanism.
