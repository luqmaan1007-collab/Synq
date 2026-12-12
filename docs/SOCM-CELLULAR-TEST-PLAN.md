# SOCM cellular and proximity validation plan

This checklist is required before describing the new cellular transport as production-ready.

## Native cellular path

1. Build the Android AAR and iOS framework.
2. Connect two Android devices using mobile data only, with each device's reachable address/port exchanged out of band.
3. Repeat with two iOS devices.
4. Test Android-to-iOS and iOS-to-Android using the same peer ID, frame format, UUID and SGN pairwise key.
5. Verify the following frame types in both directions: invite, accept, reject, end, Opus audio, text, image, file and already-encoded video frame.
6. Verify that a disabled mobile-data radio produces a clear unavailable-network error.
7. Verify that `allowCellular = false` prevents listen/connect/send.
8. Verify that a missing or incorrect pairwise key rejects the frame.
9. Verify malformed lengths, invalid UTF-8 IDs, invalid UUIDs and payloads above the 8 MiB limit are rejected.
10. Test carrier-grade NAT, IPv4-only, IPv6-only, NAT64 and inbound-firewall cases. Record expected direct-connect failures; do not silently claim universal reachability.

## Proximity helper

Use known coordinate pairs and assert:
- Same coordinate returns approximately 0 metres.
- A pair clearly inside 15,000 metres is accepted.
- A pair clearly outside 15,000 metres is rejected.
- Invalid latitude/longitude values throw/reject.
- The host app obtains location through its own permission flow and does not rely on an untrusted remote coordinate as proof of physical proximity.

## Minecraft Paper adapter

1. Build the standalone Paper plugin against Paper 1.21.4 / Java 21.
2. Verify `/synq status`.
3. Verify `/synq send` to an online player and rejection for an offline player.
4. Verify `/synq broadcast` requires the configured permission.
5. Profile idle server behavior: no scheduled repeating tasks, sockets, worker threads or GPU work.
6. Verify plugin disable cleanly unloads command registration.

## Current validation state

The code in this branch has not yet passed these device tests. CI builds and real-device interoperability results must be recorded before release.
