# SOCM: regional identity, offline reachability and cross-platform status

SOCM means **Synq Offline Calling Method**. The project keeps nearby/offline discovery separate from direct cellular transport. Neither path uses WebRTC.

## Regional identity

The shared core accepts peer identities from:
- Africa
- Europe
- Asia
- North America

The country-code registry is an identity/eligibility registry. A country being listed does not imply a radio path or a reachable cellular peer exists there.

## Nearby/offline transport

- Android uses NSD discovery and direct TCP on a reachable local network.
- iOS uses Bonjour/Network.framework discovery and direct TCP on a reachable local network.
- The existing offline voice-call prototypes carry encrypted Opus after a local peer connection exists.
- A 15 km coordinate-distance helper is available in Kotlin, Swift and TypeScript. The host app must obtain location with its own permission flow and call the helper. The SDK does not request GPS and does not automatically enforce the range in the offline call API.

## Direct cellular transport added in this branch

- Android and iOS have separate cellular-only TCP transports.
- The host app supplies a trusted 32-byte pairwise SGN key resolver.
- Native frames support call signalling, Opus audio, encoded video payloads, text, images and files.
- Native voice-call session wrappers use the existing Opus engines.
- Native messaging wrappers deliver decrypted text/image/file frames to app callbacks.
- Cellular use is automatic by default when the OS exposes a cellular internet network and mobile data is enabled. Apps can opt out with the `allowCellular` closure or `SOCMMobileDataPolicy`.
- Android declares `INTERNET`, `ACCESS_NETWORK_STATE`, and `CHANGE_NETWORK_STATE`. iOS selects `.cellular` through Network.framework. Neither platform has a special runtime permission dialog for mobile data.

A peer must provide a reachable IP address/hostname and TCP port out of band. There is no global peer directory, NAT traversal or relay. Carrier-grade NAT and inbound firewalls can block direct connections. Therefore the source code does not guarantee remote reachability across all mobile carriers.

## Not implemented or not verified

- Browser direct cellular transport. Browsers do not expose arbitrary TCP sockets, and WebRTC is intentionally not used.
- Automatic global peer discovery, address exchange, carrier NAT traversal or guaranteed remote reachability.
- Complete camera capture and synchronized video-call sessions. Type 6 transports already-encoded video frames only.
- Group-call mixing/forwarding, large-file chunking/resume, delivery receipts, offline store-and-forward and multi-hop mesh routing.
- Automatic 15 km enforcement inside the offline call API.
- Android-to-iOS cellular interoperability and real-device validation of the new cellular path.

## Physical networking limits

A peer ID is an identity, not a radio transmitter or route. Two devices on different continents cannot exchange live audio/video while both are genuinely offline and have no intermediate communications infrastructure. A serverless direct cellular call still requires an available network path and a reachable peer endpoint.

## Capability matrix

| Capability | Status |
|---|---|
| Android nearby offline voice prototype | Source exists; device testing required |
| iOS nearby offline voice prototype | Source exists; device testing required |
| Android direct cellular voice | Source exists; reachable endpoint and device testing required |
| iOS direct cellular voice | Source exists; reachable endpoint and device testing required |
| Native direct cellular text/image/file frames | Source exists; reachable endpoint required |
| Encoded video-frame transport | Frame type exists; camera/session integration absent |
| Browser direct cellular calls/messages | Not implemented |
| Android-to-iOS interoperability | Not verified |
| Offline store-and-forward | Not implemented as a complete SOCM service |
| Group calls | Not implemented |
| Offline live calls across continents with no network path | Physically impossible |

## Minecraft

The Paper plugin currently provides lightweight in-server messaging between players who are online on the same Minecraft server. It does not bridge remote servers or mobile Synq peers. It has no sockets, worker threads, scheduled polling or GPU work.

## Validation

These changes are source implementations, not production certification. Run Android Gradle and iOS Xcode builds, test on physical devices and validate the cross-platform frame codec and key exchange before using this for production calls.
