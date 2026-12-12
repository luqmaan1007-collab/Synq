# VoidMesh, TextMesh and VideoMesh

## Implemented protocol surface

- VoidMesh v1: strict binary framing, sender/recipient checks, 2 MiB payload cap, authenticated-encryption contract, direct-link session, bounded pending messages, acknowledgements, explicit retry, media retransmission cache and call/media frame types.
- TextMesh: TypeScript text API plus native Android/iOS TextMeshSOCMSession implementations with SGN-sealed messages, delivery acknowledgements, bounded pending queues, duplicate-ack caching and explicit retry.
- VideoMesh: call offer/answer/hangup state and binary media frame routing over VoidMesh. Platform codecs are supplied by a platform engine.
- Browser: WebSocket byte-link adapter and AES-GCM WebCrypto adapter. The browser adapter requires a reachable peer WebSocket endpoint; no server or endpoint is bundled.
- Android/iOS: VoidMeshSOCMAdapter carries VMSH frames over the existing SOCM direct TCP connection, fragmenting them into bounded SOCM records. Native call transports SGN-seal call offers/answers/hangups and QoS feedback; native TextMesh sessions SGN-seal messages and ACKs. It uses SOCM local discovery and peer approval.

## Codec implementations

The Web SDK contains WebCodecs Opus/H.264 capture, encode, decode, jitter buffering and bitrate adaptation. Android/iOS contain native Opus/H.264 media pipelines. They can be attached through VideoMeshEngine or the native call transport interface.

## Network boundaries

A direct peer connection works only when the remote endpoint is reachable and the network permits it. The Android/iOS SOCM adapter currently uses SOCM same-LAN discovery and proximity approval. A browser cannot listen on arbitrary TCP/UDP ports; its WebSocket adapter requires a remote endpoint that speaks the matching binary protocol. This does not bypass NAT, carrier-grade NAT, firewalls, browser mixed-content restrictions or mobile background limits.

There is no universal offline calling to a peer on an unrelated network. Offline means both peers have a working local network path (for example, the same Wi-Fi/hotspot). No relay, hosted mailbox, STUN, TURN or WebRTC is introduced.

## Security

VoidMesh delegates authenticated encryption to a host-provided VoidMeshCipher. The Web SDK provides AES-256-GCM using an already-authenticated CryptoKey. Key agreement, contact identity verification and key rotation must be completed by the host application; discovery alone is not authentication. SOCM peer approval is a transport policy, not cryptographic identity proof.

## Release status

The TypeScript protocol modules and browser transport API are covered by protocol tests. The native SOCM byte adapters are platform implementations. End-to-end Android↔iOS↔Web interoperability, call negotiation UI, real-device codec testing, background call delivery, replay-window conformance and an independent security review are still required before describing the product as production-ready.
