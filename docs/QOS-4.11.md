# QoS 4.11 — Media Feedback and Adaptive Capture

This document describes reusable quality-of-service primitives. It does not define a network transport or imply that a browser/native peer connection is available.

## Media feedback

The SDK contains media feedback and adaptation helpers for use by a host application's active call implementation. The host transport is responsible for delivering feedback to the correct peer and call.

Applications should validate, at minimum:

- The peer identity and active call identifier.
- The media stream (audio or video).
- The feedback action and sequence range.
- Rate limits and the current call state.

Do not accept feedback for an unknown peer or inactive call.

## Adaptive media

The Web SDK includes jitter-buffer and bitrate adaptation utilities. Browser media capture and codec support vary by device and browser. Applications must feature-detect the required WebCodecs APIs and handle unavailable codecs or microphone permissions.

## Transport boundary

QoS utilities do not establish peer connectivity, perform peer discovery, provide offline storage, or bypass NAT/firewalls. A future VoidMesh media adapter must define authenticated feedback framing, retransmission policy, congestion behavior and cross-platform conformance tests before these utilities can be treated as an integrated end-to-end media path.
