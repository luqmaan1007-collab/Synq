# ONX Datagram Capsule (ODC) v1

ODC is Synq's own binary datagram protocol. UDP is only the underlying packet carrier; Synq defines its own framing and authentication. No WebRTC, TURN, Bluetooth, BLE, MultipeerConnectivity or native device mesh is used.

Frame layout (network byte order): `ONXD` magic (4), version (1), frame type (1), source length (1), destination length (1), sequence (4), call ID (16), payload length (2), source bytes, destination bytes, payload bytes, HMAC-SHA256 (32). Source IDs are 1–64 bytes; destination IDs 0–64; payload is capped at 1100 bytes. Frame types: 1 registration, 2 voice. HMAC uses the enrolled device credential. Voice payloads must be end-to-end encrypted by SGN before they enter ODC. Relays authenticate the sender and forward opaque payloads.

ODC provides framing and sender authentication, not reliable delivery by itself. Calls need sequence tracking, loss concealment, congestion control, a codec, key rotation and session-level replay protection in the production media implementation.
