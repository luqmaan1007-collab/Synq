# SOCM offline implementation status

This document distinguishes source code present in this branch from features that are still missing. A protocol frame type is not the same as a working end-to-end feature.

## Implemented in this branch

- Android and iOS local peer discovery and direct TCP voice transport over a shared reachable LAN/hotspot.
- Existing native one-to-one offline Opus voice-call session prototype.
- SOCM v1 frame types for invite, accept, reject, end, audio, text, image, file, video, group join/leave/end, receipt and transfer chunk.
- Shared TypeScript frame encoder/decoder with the same 38-byte header layout as the native transports.
- Android and iOS pairwise SGN-encrypted offline text, small image/file payloads and encoded-video-frame send/receive wrappers.
- Multiple frame-listener subscriptions so a messaging listener does not overwrite the call-session listener.
- Native camera capture and H.264 codec building blocks already exist in the repository and can be integrated by a host app.

## Not implemented or not verified

- **Large attachments:** offline image/file wrappers currently send a single SOCM frame. Payloads are limited to approximately 60 KiB before encryption overhead. Chunked/restartable transfer, progress, persistence and delivery receipts are not yet wired into native offline messaging.
- **Offline group calls:** group frame identifiers exist, but there is no complete group coordinator, multi-peer audio fanout/mixing, participant state machine, or group-call recovery.
- **Offline video calls:** encoded-video frame transport is exposed, but camera capture → H.264 encode → encrypted transport → decode/render is not connected as a complete offline video-call session on Android or iOS.
- **Web offline calls/messages:** no browser-compatible peer transport or native companion bridge is implemented. The Web SDK does not yet join Android/iOS SOCM LAN sessions.
- **Android ↔ iOS interoperability:** the common frame layout is aligned, but end-to-end encrypted messaging, audio and media interoperability has not been validated on physical devices.
- **15 km proximity:** the SDK exposes coordinate distance measurement and a 15,000 m policy threshold. It does not extend Wi-Fi/Bluetooth/radio range. Actual reach depends on the network/radio, terrain, obstacles and intermediate peers; 15 km cannot be promised by ordinary phones.
- **Global calling:** the separate native cellular path requires internet/mobile data, a reachable peer host/port and compatible key setup. Carrier NAT/firewalls can prevent direct inbound connections. There is no global directory, NAT traversal or relay in this branch.

## Required work before calling SOCM complete

1. Implement bounded chunking, resumable transfer, deduplication and persistence for attachments.
2. Build group call participant control and a single capture/encode pipeline with per-peer encryption and fanout.
3. Connect camera capture, H.264 encode/decode and remote rendering to offline sessions on both native platforms.
4. Implement a browser transport through a supported local companion bridge or compatible peer radio adapter; do not use WebRTC.
5. Add cross-platform golden-vector tests and physical Android ↔ iOS ↔ Web device tests.
6. Verify permission flows, privacy indicators, reconnect behaviour, battery/thermal limits and security review.

**Status:** partial native offline prototype. It is not yet a complete cross-platform offline calling and messaging product and must not be marketed as one.
