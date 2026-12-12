# SOCM — Synq Offline Calling Method

**Status: native Android and iOS prototype committed; not yet validated on physical devices or certified for production.**

SOCM is Synq's own offline calling protocol and transport. It uses Bonjour/mDNS discovery and direct TCP sockets on a shared local network. It does not use WebRTC, a central server, a hosted address, a VPS, STUN or TURN.

## What "offline" means

Both phones must still have a local network path. Internet access is not required: connect both devices to the same Wi-Fi network or let one phone create a Wi-Fi hotspot and connect the other phone to it. SOCM discovers peers automatically; users do not type IP addresses or server URLs.

SOCM does not currently provide Bluetooth calling, Wi-Fi Direct group formation, cross-network NAT traversal, or calls between devices on unrelated networks. If the phones have no shared local network, they cannot reach one another with this version.

## Implemented source

- Android: `packages/synq-android/src/main/java/dev/synq/android/SOCMOffline.kt`
  - `SOCMOfflineTransport`: NSD discovery, TCP listener, direct peer connections, bounded binary frames.
  - `SOCMOfflineCallSession`: invite/accept/reject/end and encrypted Opus audio.
- iOS: `packages/synq-ios/Sources/Synq/SOCMOffline.swift`
  - `SOCMOfflineTransport`: Bonjour discovery, Network.framework TCP listener/connections, bounded binary frames.
  - `SOCMOfflineCallSession`: invite/accept/reject/end and encrypted Opus audio.
- Both platforms use the same SOCM/1 frame layout and Synq SGN AES-GCM sealing for audio payloads.

## SOCM/1 frame

TCP stream records use a four-byte unsigned big-endian length prefix followed by:

| Offset | Size | Field |
|---:|---:|---|
| 0 | 4 | ASCII magic `SOCM` |
| 4 | 1 | Version (`1`) |
| 5 | 1 | Type: INVITE=1, ACCEPT=2, REJECT=3, END=4, AUDIO=5, MESSAGE=6, FILE=7, IMAGE=8, PROXIMITY=9, VOIDMESH=10 |
| 6 | 2 | Reserved; must be zero |
| 8 | 8 | Sequence number |
| 16 | 1 | Sender ID byte length (1–64) |
| 17 | 1 | Recipient ID byte length (1–64) |
| 18 | 4 | Payload length (0–60 KiB) |
| 22 | 16 | Call UUID |
| 38 | variable | Sender ID, recipient ID, payload |

Discovery service names encode the peer identity. For current DNS-SD compatibility, SOCM peer IDs used for advertising are limited to 40 UTF-8 bytes.

## Android usage

The application must request microphone permission at runtime before the user accepts or starts a call.

```kotlin
val transport = SOCMOfflineTransport(context, deviceId)
transport.onPeerFound = { peerId -> /* show discovered nearby peer */ }
transport.start()

// Establish the same 32-byte SGN session key on both trusted peers first.
val call = SOCMOfflineCallSession(
    context = context,
    transport = transport,
    peerId = remotePeerId,
    sessionKey = sessionKey,
    onIncomingCall = { /* show incoming-call UI */ }
)

// Caller:
call.call()

// Receiver, after the user accepts:
call.accept()

// End:
call.end()
```

## iOS usage

The containing app must include these keys in its Info.plist:

- `NSLocalNetworkUsageDescription`: explain that Synq discovers nearby devices for offline calls.
- `NSBonjourServices`: include the array item `_synq-socm._tcp`.

The app must also request microphone access with `NSMicrophoneUsageDescription`.

```swift
let transport = SOCMOfflineTransport(peerID: deviceID)
transport.onPeerFound = { peerID in /* show discovered nearby peer */ }
try transport.start()

// Establish the same 32-byte SGN session key on both trusted peers first.
let call = try SOCMOfflineCallSession(
    transport: transport,
    peerID: remotePeerID,
    sessionKey: sessionKey,
    onIncomingCall: { /* show incoming-call UI */ }
)

// Caller:
try call.call()

// Receiver, after the user accepts:
try call.accept()

// End:
call.end()
```

## Security and remaining work

Audio packets are sealed with SGN AES-256-GCM using the call UUID as authenticated context. The caller must establish and authenticate the same 32-byte session key with the intended peer before starting a call. SOCM discovery names are not proof of identity; do not trust a discovered peer solely because it appears nearby.

The prototype currently supports one active peer connection per peer identity and one call handler per transport instance. The VoidMeshSOCMAdapter now segments/reassembles VMSH frames over SOCM records (up to 2 MiB per VMSH frame). It does not add internet rendezvous, NAT traversal, background incoming-call delivery, Bluetooth or Wi-Fi Direct. SOCM's offline call session remains audio-focused; VideoMesh call control and media routing are a separate layer and require a compatible platform engine and transport. Device-level Opus availability varies. Validate on real Android and iOS hardware before release.

## VoidMesh transport bridge

SOCM record type 10 carries bounded VoidMesh fragments. Android and iOS `VoidMeshSOCMAdapter` split VMSH frames into 48 KiB chunks, validate transfer IDs/counts/total lengths, limit concurrent reassemblies and expire incomplete transfers. The complete VMSH frame can carry up to 2 MiB of payload. SOCM's outer record remains capped at 60 KiB.
