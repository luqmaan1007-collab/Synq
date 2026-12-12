# Synq architecture

Synq is a cross-platform communications SDK. The current transport direction is VoidMesh, with TextMesh for messaging and VideoMesh for call control/media routing.

## Components

- Core TypeScript: device identity, SGN key agreement/encryption primitives, VoidMesh framing/session, TextMesh and VideoMesh APIs.
- Browser SDK: WebSocket byte-link client, WebCrypto AES-GCM adapter, WebCodecs Opus/H.264 engine and adaptive QoS.
- Android/iOS: native Opus/H.264 call pipelines, VMSH frame codec, TextMesh session and SOCM-backed direct TCP adapter.
- SOCM: local-network discovery and direct peer socket transport for nearby devices.

## Transport boundaries

VoidMesh does not create a hosted endpoint, relay, mailbox or rendezvous service. Native SOCM is limited to a reachable local network path and its peer approval policy. Direct cellular links require a known reachable address and port.

Browsers cannot listen on arbitrary TCP/UDP ports. The browser adapter connects outward to a compatible WebSocket endpoint; no WebSocket server is bundled. NAT, carrier-grade NAT, firewalls and mobile background limits can block direct links.

## Security

VoidMesh requires an authenticated AEAD cipher. The browser package provides AES-256-GCM for an already-authenticated CryptoKey. Native packages use SGN AES-GCM. Applications remain responsible for identity verification, key agreement, rotation, durable storage and user consent. Discovery is not cryptographic authentication.

## Current status

Protocol/session APIs and native/browser adapters are implemented in source. End-to-end interoperability, platform WebSocket server support, replay-window conformance, background call delivery, hardware validation and an independent security review remain outstanding.
