# Synq security review status

This document describes the current review scope; it is not a security certification.

## Implemented security controls

- SGN provides X25519/HKDF-SHA256 session key derivation and AES-256-GCM authenticated encryption.
- VoidMesh validates frame structure, version, peer-ID lengths, payload bounds and expected sender/recipient.
- TextMesh seals messages and acknowledgements and bounds pending delivery state.
- Native SOCM adapters bound frame size, fragment count, concurrent reassemblies and reassembly lifetime.
- Browser VoidMesh uses AES-GCM through WebCrypto and requires an application-authenticated CryptoKey.

## Required before production

- Independently review identity verification, key agreement, key rotation and contact recovery.
- Add a complete cross-platform replay window and formal sequence-number handling.
- Fuzz all TypeScript/Kotlin/Swift parsers and fragment reassembly code.
- Validate denial-of-service resistance, malformed-frame handling and memory limits.
- Test Android↔iOS↔Web interoperability on physical devices and restrictive networks.
- Review permission prompts, background behavior, battery use and data retention.
- Complete an independent penetration test and cryptographic review.

Local discovery, proximity approval and a successful socket connection are not proof of peer identity. A direct link is not guaranteed to work through NAT, carrier-grade NAT or firewalls.
