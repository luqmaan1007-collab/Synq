# Synq media pipeline

The media pipeline carries Opus audio and H.264 video as bounded, fragmented, authenticated payloads over VoidMesh media frames.

## Platform codecs

- Browser: WebCodecs Opus/H.264, getUserMedia, canvas rendering and capability checks.
- Android: native Opus/H.264 codec pipeline, microphone/camera capture and Surface rendering.
- iOS: Opus/H.264 native codec pipeline, AVFoundation capture and SynqRemoteVideoView rendering.

## Packetization and security

The media fragment envelope carries stream ID, key-frame flag, frame ID, fragment index/count and timestamp. SGN encrypts each media fragment. VoidMesh then authenticates and transports the encrypted fragment over the established direct peer link. VMSH frames support up to 2 MiB payloads; the SOCM adapter segments larger frames into bounded local transport records.

## VideoMesh

VideoMesh sends call offers, answers, hangups and media frames through VoidMesh. Platform engines own capture, codec negotiation and playout. Video is optional and must be disabled when either peer lacks a compatible H.264 encoder/decoder or camera permission.

## Limitations

Codec availability and capture permissions vary by device/browser. SOCM direct transport is local-network based. The browser WebSocket adapter requires a compatible reachable peer endpoint. There is no universal offline internet calling, relay fallback or NAT traversal.
