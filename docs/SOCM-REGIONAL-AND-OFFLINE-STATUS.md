# SOCM: regional identity, offline reachability and cross-platform status

SOCM means **Synq Offline Calling Method**. It is Synq's non-WebRTC, direct-device transport prototype.

## Regional identity

The shared core accepts peer identities from:
- Africa
- Europe
- Asia
- North America

The country-code registry is an identity/eligibility registry. A country being listed means Synq can represent that peer's region; it does **not** mean an offline radio path exists to that country.

## What the current native prototype does

- Android: `SOCMOffline.kt` advertises and discovers nearby peers with Android NSD and opens direct TCP sockets on the same reachable local network.
- iOS: `SOCMOffline.swift` advertises and discovers nearby peers with Bonjour/Network.framework and opens direct TCP connections on the same reachable local network.
- Voice: the native SOCM call-session prototypes carry encrypted Opus audio frames after a peer connection has been established.
- No WebRTC, STUN, TURN, HTTPS signalling endpoint, hosted Synq server, or Synq relay is used by this local-network path.

This is a prototype and requires real-device interoperability, security, lifecycle, permission, and network testing. It is not a claim of production readiness.

## What is not implemented yet

- A browser SOCM transport that works offline across Web, Android, and iOS.
- A common, tested Android/iOS/Web group-call protocol and mixer/forwarding strategy.
- SOCM video-frame transport and synchronized audio/video sessions.
- Store-and-forward message persistence, authenticated peer discovery, replay protection, and robust multi-hop routing.
- A direct internet path that reliably traverses carrier-grade NATs and firewalls without an intermediary.

The native source now contains separate local-offline and direct-cellular paths. The cellular path supports voice call signalling/Opus and encrypted text/image/file frames when a reachable peer endpoint exists. It is not a completed global calling system, universal group calling, or full video calling implementation.

## The physical networking limit

A peer ID is an identity, not a radio transmitter or route. Two devices on different continents cannot exchange live audio/video while both are genuinely offline and have no intermediate communications infrastructure.

A no-hosted-server global mode could be explored using direct custom transports over whatever network connectivity the devices already have. However:
- Internet-connected direct paths may fail behind NAT/firewalls without a rendezvous or relay mechanism.
- If all devices are offline, live delivery is possible only when a physical path exists (for example, nearby radio/Wi-Fi mesh peers); the path cannot span oceans using ordinary phone radios.
- Store-and-forward can carry messages later when a device physically encounters another peer, but it is not a real-time call.
- Browsers do not expose general raw TCP/UDP sockets. Web Bluetooth is not a universal cross-browser/iOS solution. A web client therefore cannot be promised the same offline reach as native apps without a supported browser transport or a native bridge.

## Honest capability matrix

| Capability | Current status |
|---|---|
| Android to Android nearby offline voice prototype | Implemented in source; device testing required |\n| Android direct cellular voice and messaging | Implemented in source; reachable peer endpoint and device testing required |\n| iOS direct cellular voice and messaging | Implemented in source; reachable peer endpoint and device testing required |
| iOS to iOS nearby offline voice prototype | Implemented in source; device testing required |
| Android to iOS nearby offline interoperability | Not yet verified |
| Web to native offline calls | Not implemented |
| Direct cellular text/image/file frames | Implemented in native source; peer endpoint required |\n| Offline text store-and-forward | Not implemented as a complete SOCM service |
| Offline group calls | Not implemented |
| Encoded video frame transport | Frame type exists; camera/session integration not implemented |\n| Offline video calls | Not implemented |
| Live calls across continents with no network path | Physically impossible |

## Engineering sequence

1. Stabilize and test the shared SOCM frame format across Kotlin and Swift.
2. Add authenticated discovery, secure session establishment, replay protection, bounded queues, and reconnection handling.
3. Build and test Android-to-iOS nearby interoperability.
4. Define a browser transport contract and test actual supported browser capabilities before claiming Web parity.
5. Add group audio, then video, with explicit bandwidth and battery limits.
6. Only after those tests, evaluate direct internet transports separately from the truly offline local mesh.

Do not change the status table to "implemented" until there are automated tests and real-device results for that feature.
