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

## Synq VoidMesh

VoidMesh is the proposed serverless, peer-to-peer architecture for Synq messaging, calling and multilayer transport. It is intended to remove the requirement for an app developer to configure a hosted ONX address, HTTPS endpoint, VPS or central Synq server.

**VoidMesh is not implemented in the current AAR yet.** The current Android source contains legacy relay-oriented messaging components and media-related classes. It does not yet expose a complete VoidMesh peer discovery, direct transport, multilayer routing, reliable delivery or end-to-end calling API.

The planned Android API shape is documented as a design target, not working code:

```kotlin
// FUTURE API — design example only; not available in the current AAR.
val synq = SynqVoidMesh.create(
    identity = SynqIdentity.loadOrCreate(),
    profile = SynqProfile.PEER_TO_PEER
)

synq.messages.send(
    recipient = peerId,
    content = SynqContent.Text("Hello")
)

synq.calls.start(peerId)
```

The final API must be agreed and implemented before this example can compile.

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

See [VoidMesh architecture](../../docs/VOIDMESH-DESIGN.md) for the protocol proposal.
