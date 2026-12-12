# SOCM direct cellular transport

SOCM now has a separate native cellular path alongside the existing local-network/offline discovery path.

## Native APIs

- Android: `SOCMCellularTransport.kt`, `SOCMCellularCallSession`, and `SOCMCellularMessaging`.
- iOS: `SOCMCellularTransport.swift`, `SOCMCellularCallSession`, and `SOCMCellularMessaging`.
- Shared core: `socmDistanceMeters` and `isWithinSOCMOfflineRange` measure the optional 15 km offline proximity policy.
- No WebRTC, STUN, TURN, hosted relay, Synq endpoint or VPS is used by this transport.

## Cellular use and permissions

The native transports default to using cellular when the operating system reports a cellular network and mobile data is enabled. The app can pass an `allowCellular` closure to opt out. `SOCMMobileDataPolicy` defaults to allow and persists a `NEVER` choice if the app chooses to expose that setting.

There is no special mobile-data runtime permission on Android or iOS:

- Android declares `INTERNET`, `ACCESS_NETWORK_STATE`, and `CHANGE_NETWORK_STATE`. These are manifest permissions, not a special user-facing mobile-data permission prompt. The cellular transport requests an available `TRANSPORT_CELLULAR` network.
- iOS uses Network.framework with `.requiredInterfaceType = .cellular` and permits expensive/constrained paths. iOS does not provide a general-purpose mobile-data permission dialog.

If mobile data is off, blocked by the carrier, or unavailable, the cellular transport reports an error instead of silently falling back to Wi-Fi.

## Establishing a remote peer connection

The caller must know the peer's reachable host and TCP port and call `connect(peerId, host, port)`. A listener must call `listen(port)` and share the selected port with a trusted peer through an out-of-band mechanism. The SDK does not provide a global peer directory or address exchange service.

A direct connection succeeds only when the remote address is reachable. Carrier-grade NAT, inbound firewall rules, private IPv4 addresses and carrier restrictions can block it. No client-only algorithm can guarantee direct inbound connectivity across every carrier without a rendezvous/relay or a reachable intermediary. This implementation deliberately does not add one.

## Frame types and encryption

The shared frame type values are:

| Type | Meaning |
|---:|---|
| 1–4 | Call invite, accept, reject, end |
| 5 | Opus audio packet |
| 6 | Encoded video frame payload |
| 7 | Text message |
| 8 | Image payload |
| 9 | File payload |

Every payload is sealed/opened with the existing Synq SGN AES-256-GCM frame primitive. The host app must provide a trusted 32-byte pairwise key through `keyForPeer`; the transport does not invent a shared secret or perform peer-key verification by itself. Use Synq's authenticated identity/key-establishment layer before accepting a peer key.

The current message transport accepts up to 8 MiB per frame. It does not yet implement resumable chunked large-file transfer, delivery receipts or offline store-and-forward. The native call session connects Opus voice. Type 6 can carry already-encoded video frames, but a complete camera capture, synchronization and video-call session is not included yet. Group-call mixing/forwarding is also not implemented.

## Offline 15 km proximity measurement

The Kotlin, Swift and TypeScript helpers calculate geodesic distance from two coordinates using the haversine formula and expose a 15,000 metre limit. The SDK does not request GPS permission itself. The host app must obtain location under its own platform permission flow, exchange trusted peer coordinates, then call `requireWithinOfflineRange` before starting an offline proximity call if it wants the limit enforced. Location accuracy and spoofing must be considered; the value is a policy check, not a radio-range guarantee.

This measurement is separate from the cellular transport: remote cellular calls are not limited to 15 km.

## Browser and Minecraft status

A normal browser cannot open arbitrary TCP sockets or force a cellular interface. This direct cellular transport is native Android/iOS only. A Web implementation would require a browser-supported transport or a native bridge; WebRTC is intentionally not used, and this repository does not claim Web cellular parity.

The Paper plugin is a lightweight in-game adapter for messages between players who are online on the same Minecraft server. It does not currently bridge remote Minecraft servers or mobile Synq peers. It performs no idle polling, opens no socket, uses no GPU and schedules no background worker.

## Resource behavior

The Paper plugin is idle between commands. The native transport creates bounded worker capacity and performs no periodic polling. Active encryption, audio capture, network I/O and media decoding necessarily consume CPU, memory and battery; zero resource usage during an active call is not physically possible.

## Minimal native usage

Android (the trusted key store must return the same 32-byte SGN session key on both devices):

```kotlin
val mobilePolicy = SOCMMobileDataPolicy(context)
val transport = SOCMCellularTransport(
    context = context,
    peerId = localPeerId,
    keyForPeer = { trustedKeyStore.sessionKeyFor(it) },
    allowCellular = { mobilePolicy.mayUseCellular() }
)
transport.onCellularAvailable = {
    transport.connect(remotePeerId, remoteReachableHost, remotePort)
}
transport.listen(localPort)

val messages = SOCMCellularMessaging(transport, remotePeerId)
messages.onText = { messageId, text -> renderMessage(messageId, text) }

val call = SOCMCellularCallSession(context, transport, remotePeerId)
call.call()
```

iOS:

```swift
let mobilePolicy = SOCMMobileDataPolicy()
let transport = SOCMCellularTransport(
    peerID: localPeerID,
    keyForPeer: { trustedKeyStore.sessionKey(for: $0) },
    allowCellular: { mobilePolicy.decision != .deny }
)
try transport.listen(port: localPort)
try transport.connect(peer: remotePeerID, host: remoteReachableHost, port: remotePort)

let messages = SOCMCellularMessaging(transport: transport, peerID: remotePeerID)
messages.onText = { messageID, text in renderMessage(messageID, text) }

let call = try SOCMCellularCallSession(transport: transport, peerID: remotePeerID)
try call.call()
```

The example host/key-store names are application-owned placeholders. The app must create and authenticate the pairwise key through Synq's identity/handshake layer before returning it from `keyForPeer`. Start the listener on the remote device and connect to that remote listener's actual reachable port. The connection is asynchronous; surface `onPeerConnected` and `onError` to the app UI.
