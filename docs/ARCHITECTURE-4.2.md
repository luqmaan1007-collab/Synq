# Synq 4.2 architecture

Synq uses its own ONX/SGN protocol. No WebRTC and no TURN dependency is present.

* ONX: address book, peer discovery, route advertisements, polling cadence, relay queue and store-and-forward.
* SGN: signed handshake, capability negotiation, session keys and replay windows.
* SNC: native audio I/O and framed voice packets.
* Vault: encrypted-at-rest queue and device identity material.
* Mesh: BLE discovery/data link and multi-hop forwarding.

## Wire frame

Every frame is length-delimited: magic `SQ`, protocol version, frame type, flags, session ID, sequence, expiry, payload length, payload, and authentication tag. SGN establishes authenticated sessions; application payloads are AEAD protected. Relays forward opaque ciphertext and cannot read message content.

## Region policy

The initial service policy enables Europe, Asia and Africa. North America and Oceania remain reserved for a future policy update. Region policy is service routing policy, not a radio or physical reachability guarantee.

## Offline behavior

BLE supports nearby discovery and short data transfers. Multi-hop delivery is store-and-forward across participating devices. Live voice needs a continuously available path with sufficient throughput and latency.
