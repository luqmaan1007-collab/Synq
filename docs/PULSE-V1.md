# Synq Pulse v1

**Status: implemented binary framing in TypeScript, Kotlin and Swift. Pulse is a packet codec only; it has no WebRTC or browser transport adapter.**

Pulse provides a compact binary frame format that can be reused by native and web applications. Transport is deliberately separate; the current native offline calling transport is SOCM, documented in [SOCM Offline Calling](SOCM-OFFLINE-CALLING.md). No WebRTC transport is included.

## Wire format

All integers are unsigned big-endian. The fixed header is 18 bytes:

| Offset | Size | Field |
|---:|---:|---|
| 0 | 4 | ASCII magic `SPUL` |
| 4 | 1 | Version (`1`) |
| 5 | 1 | Type: DATA=1, ACK=2, PING=3, PONG=4 |
| 6 | 1 | Flags (currently zero) |
| 7 | 1 | Reserved (zero) |
| 8 | 4 | Sequence number |
| 12 | 1 | Sender UTF-8 byte length (1–64) |
| 13 | 1 | Recipient UTF-8 byte length (1–64) |
| 14 | 4 | Payload byte length (0–1 MiB) |
| 18 | variable | Sender ID, recipient ID, payload |

Decoders reject unknown versions/types, nonzero reserved bits, invalid UTF-8 IDs, oversized payloads, truncated frames and trailing bytes.

## Security boundary

Pulse framing is not encryption or peer authentication. Applications must encrypt payload bytes and authenticate the peer using the Synq SGN handshake before sending private data. Do not send plaintext private messages through the raw data channel. The initial implementation does not yet provide retransmission, persistent offline delivery, peer discovery, voice/video integration or cross-network NAT traversal.

## Platform APIs

- TypeScript: `encodePulseFrame`, `decodePulseFrame`, `PulseType`
- Kotlin: `SynqPulse.encode`, `SynqPulse.decode`
- Swift: `SynqPulse.encode`, `SynqPulse.decode`

All three codecs use the exact same SPUL/1 byte layout. Run `npm test` after `npm run build` for the TypeScript conformance tests.
