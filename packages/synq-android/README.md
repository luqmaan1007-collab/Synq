# Synq Android SDK

## Add the published AAR

Copy the AAR you publish into your Android app module:

```text
app/
  libs/
    synq-android-release.aar
```

In `app/build.gradle.kts`:

```kotlin
dependencies {
    implementation(files("libs/synq-android-release.aar"))
}
```

The original Synq Android source remains in this repository under `packages/synq-android/`. The AAR is the compiled library your app consumes. Minimum Android SDK: API 26 (Android 8.0).

## SOCM — Synq Offline Calling Method

The Android source now includes a native SOCM prototype. It discovers nearby Synq devices using Android NSD and connects directly over TCP on the same local Wi-Fi network or phone hotspot. It does not use WebRTC, a hosted server, an IP address entered by the user, STUN or TURN.

Main APIs:
- `SOCMOfflineTransport(context, peerId)` — advertise, discover and connect to nearby peers.
- `SOCMOfflineCallSession(..., sessionKey)` — encrypted Opus voice-call lifecycle.

Request `RECORD_AUDIO` at runtime before starting or accepting a call. Both phones need a shared local network; internet access can be off, but this version is not Bluetooth or Wi-Fi Direct and cannot connect phones on unrelated networks.

See [SOCM Offline Calling](../../docs/SOCM-OFFLINE-CALLING.md) for API usage, iOS configuration and protocol details. This is a prototype, not a production-certified calling service.

## Resource use

Synq should do no continuous work when the app is idle and no Synq session is active. Active peer discovery, encryption, message transfer and calls necessarily use some CPU, RAM, battery and network bandwidth. Ordinary text messaging does not need GPU acceleration. Video can use hardware media acceleration where supported. No zero-resource claim or measured benchmark is available.

## Requirements before release

- Direct peer discovery and identity verification.
- Peer-to-peer connection establishment across different network types.
- Multilayer routing and loop prevention.
- Reliable delivery, acknowledgements and bounded store-and-forward behavior.
- End-to-end encryption and replay protection.
- Audio/video session lifecycle and resource cleanup.
- Matching Web, Android and iOS protocol implementations.
- Real-device interoperability and security testing.

See [SOCM Offline Calling](../../docs/SOCM-OFFLINE-CALLING.md) for the implemented native offline-calling prototype.
