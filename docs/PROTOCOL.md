# Synq protocol overview

## VoidMesh v1

VMSH frames use network byte order and contain: magic (4 bytes), version (1), frame type (1), sequence (4), sender ID length (2), recipient ID length (2), payload length (4), UTF-8 sender/recipient IDs and payload. The payload maximum is 2 MiB. Frame types are hello, message, ack, call-offer, call-answer, hangup and media.

All application payloads are sealed with an authenticated encryption key established and verified by the host application. The session checks sender and recipient identities and maintains a bounded retry queue for messages.

## TextMesh

TextMesh uses encrypted message envelopes with message IDs and acknowledgements. The TypeScript and native SOCM implementations expose bounded pending queues and explicit retry. Durable offline storage is not included; an application may supply its own encrypted store.

## VideoMesh

VideoMesh defines call offer/answer/hangup state and media frame routing. Opus/H.264 capture and playout are supplied by the platform media engine. Feedback uses a bounded control payload for NACK and picture-loss/keyframe requests.

## Native SOCM transport envelope

Android/iOS SOCM adapters carry complete VMSH frames over the existing direct TCP peer connection. They split frames into bounded records and reassemble them with transfer-size, fragment-count, concurrency and expiry limits. SOCM discovery and proximity approval remain transport policy, not cryptographic identity verification.

## Browser transport

The browser WebSocket adapter connects to a compatible reachable WebSocket peer endpoint and transfers binary VMSH frames. Browsers cannot listen on arbitrary TCP/UDP sockets; this adapter does not provide a native server, relay or NAT traversal.
