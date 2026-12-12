# SOCM proximity and cellular transport

## Proximity policy

The shared core exposes `distanceMeters` and `isWithinSOCMOfflineRange` using the Haversine great-circle calculation. The native adapters expose the same 15,000 metre policy:

- Android: `SOCMProximity`
- iOS: `SOCMProximity`

The range check is geographic, not radio ranging. Both peers must explicitly exchange fresh coordinates before the caller can evaluate the distance. Missing or stale coordinates fail closed. Android uses a cached location no older than 60 seconds; iOS requests a current foreground location and rejects stale fixes. The app must ask the user before sharing coordinates.

### App permissions

Android's library manifest declares coarse and fine location. The host app must still request one of these at runtime before calling `lastKnownPoint()`. It must explain the purpose and handle denial.

iOS has no library-level permission declaration. The host app must add `NSLocationWhenInUseUsageDescription` to its Info.plist and call `SOCMProximity.requestPermission()` from an explained user action.

A 15 km geographic ceiling is not a promise that Wi-Fi/Bluetooth radio can communicate over 15 km. This policy only rejects peers whose reported coordinates are farther apart. It does not create a multi-hop mesh or guarantee a radio route.

## Cellular path

- Android: `SOCMCellularTransport` requests an Internet-capable cellular `Network` and creates a TCP socket through that network's socket factory.
- iOS: `SOCMCellularTransport` requires a cellular interface using Network.framework.
- The cellular policy defaults to allowing the OS's cellular route when no preference has been stored. A saved `NEVER` choice blocks it. Apps can still present Always / No / Only this time using `SOCMMobileDataPolicy.setChoice`.
- Android declares `INTERNET`, `ACCESS_NETWORK_STATE`, and `CHANGE_NETWORK_STATE`; there is no separate runtime permission for mobile data. iOS has no general mobile-data permission prompt.

These are direct TCP path primitives for a peer endpoint that is already known and reachable. They do not provide peer discovery, a public address, NAT traversal, or a rendezvous service. Carrier-grade NAT and firewalls can block inbound connections. No serverless SDK can guarantee remote reachability across every carrier without a relay or another reachable peer.

## SOCM payload frames

The local SOCM frame codec reserves types 6, 7 and 8 for text messages, file chunks and image chunks, and type 9 for the proximity handshake. Message and attachment payloads use the shared SGN AES-GCM frame primitive. One encrypted frame is limited to 60 KiB; applications must chunk larger files and reassemble them. These frame types are not a persistent offline mailbox.

The new cellular TCP classes expose a direct socket/connection but are not yet wired into `SOCMOfflineCallSession` or a complete remote messaging session. The current native call session still attaches to the Bonjour/NSD local transport. Do not describe remote cellular calling, remote cellular message delivery, cross-platform interoperability, or offline store-and-forward as completed until those sessions, discovery, security handshake and device tests are implemented.

## Browser

The Web SDK exports the shared geographic calculation. Browsers automatically use the operating system's selected network for ordinary network APIs, but do not expose a portable API to force cellular routing or create arbitrary raw TCP sockets. Because Synq does not use WebRTC and does not rely on a hosted WebSocket/WebTransport relay, remote browser-to-native cellular sessions are not implemented by these native TCP adapters.

## Resource use

The direct cellular adapters are idle until explicitly connected. Proximity checks are on-demand, not polled continuously. Voice and encryption consume CPU while active; no implementation can promise zero CPU/RAM. The Paper plugin is separately designed with no idle polling, timers, media processing, or background workers.


## Automatic discovery enforcement and cellular session APIs

Both native transports now gate peer discovery on a proximity handshake:

1. The host app obtains the user's foreground location and sets it before starting SOCM.
2. The host configures `proximityKeyProvider` to return the 32-byte shared key for the discovered contact.
3. When a peer is found, the transports exchange AES-GCM-encrypted coordinates using that contact key.
4. Each side calculates the geographic distance. `onPeerFound` is emitted only after the peer passes the 15 km check. Out-of-range peers and peers with missing location/key are rejected. Normal call/message frames are blocked until approval.

Android API outline:

```kotlin
val proximity = SOCMProximity(context)
val transport = SOCMOfflineTransport(context, localPeerId)
transport.setLocalProximityPoint(proximity) // requires foreground location permission + fresh cached fix
transport.proximityKeyProvider = { peerId -> contactKeys[peerId] } // 32-byte shared key
transport.start()
```

iOS API outline:

```swift
let transport = SOCMOfflineTransport(peerID: localPeerID)
transport.proximityKeyProvider = { peerID in contactKeys[peerID] } // 32-byte shared key
let proximity = SOCMProximity()
proximity.onLocation = { point in
    guard let point else { return }
    do {
        try transport.setLocalProximityPoint(point)
        try transport.start() // start only after the location callback supplies a fix
    } catch { print(error) }
}
proximity.requestPermission()
```

Direct cellular session API:

- Android: `SOCMOfflineTransport.connectCellularPeer(host, port, remotePeerId, policy, ...)`
- iOS: `SOCMOfflineTransport.connectCellularPeer(host:port:peerID:policy:)`

These attach the cellular TCP connection to the exact same SOCM frame transport used by `SOCMOfflineCallSession` and `SOCMOfflineMessagingSession`. Once the encrypted proximity handshake succeeds, call signalling/audio and encrypted text/file/image frames use that connection. The messaging session exposes `sendMessage`, `sendFileChunk` and `sendImageChunk`.

The app must wait for `onPeerFound` before starting a call or sending a message. The Android `onConnected` callback means TCP connected, not that the proximity handshake passed.

The app must supply the peer's existing 32-byte shared key through `proximityKeyProvider`; location coordinates are encrypted and are not sent in clear text. This exchange does not create a key agreement protocol or authenticate a peer identity on its own—the key must already be securely associated with that contact.

### Remaining connectivity limits

A cellular connection can be initiated only when the app already knows a reachable host and port for the peer. The transport does not discover a public IP, traverse carrier NAT, or create an inbound route through a carrier firewall. No hosted rendezvous/relay or WebRTC is used. Therefore this is a working direct cellular path for reachable endpoints, not guaranteed internet-wide calling.

The Web SDK still cannot open arbitrary TCP sockets or force a cellular interface. Browser-to-native cellular SOCM remains unavailable without a browser-supported transport and a reachable peer path.