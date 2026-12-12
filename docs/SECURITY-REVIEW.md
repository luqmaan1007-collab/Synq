# Independent security review — Synq 4.10.0

**Status: NOT AUDITED.** This document is a hand-off checklist, not a certificate or a claim that an independent review occurred. An independent auditor must be an external qualified security team with no role in implementing this code.

## Required scope

1. SGN/2 identity enrolment, signature verification, transcript binding, key confirmation, rotation, revocation and forward-secrecy claims.
2. AEAD nonce uniqueness, replay protection, sequence wrap, key separation, attachment key wrapping and metadata leakage.
3. ODC/1 authentication, UDP source validation, relay authorization, abuse/rate limits and denial-of-service resistance.
4. ONX authentication, authorization, durable queue isolation, attachment ACLs, expiry and regional routing.
5. SMD/1 fragment parsing, allocation bounds, reassembly expiry, duplicate handling, retransmission cache and feedback spoofing.
6. WebSocket origin/authentication policy, TLS configuration, browser permission handling and XSS/content injection risks.
7. Android Keystore/iOS Keychain integration, memory lifetime, logs, crash reports and secret erasure.
8. Dependency inventory, build provenance, SBOM, reproducible builds and update/signing process.

## Evidence to request

- Written threat model and protocol state diagrams.
- Independent source review and cryptographic protocol review.
- Fuzzing results for ODC/SMD/ONX parsers and attachment endpoints.
- Penetration-test report with severity, exploitability and remediation verification.
- Cross-platform test vectors for all handshake, encryption, fragmentation and replay cases.

## Release decision

Do not label Synq production-secure or launch a public calling service until the external report is received, critical/high findings are fixed, and the auditor verifies the fixes. This repository cannot perform or attest to an independent audit itself.
