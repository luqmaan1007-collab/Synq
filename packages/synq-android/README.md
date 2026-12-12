# Synq Android SDK

This guide is for apps integrating the prebuilt Synq Android AAR. It documents the current Android API in this repository; it does not claim that every iOS/Web feature is already implemented on Android.

## 1. Add the AAR to your app

Copy the AAR you distribute into your Android app module:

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

Keep the original Synq source project in this repository under `packages/synq-android/`. The AAR is the compiled binary your app consumes; you do not need to rebuild the AAR just to use it.

The library's minimum Android SDK is API 26 (Android 8.0).

## 2. Get your ONX server address

An ONX address is the HTTPS base URL of the ONX server you deploy and operate. For example:

```text
https://onx.example.com
```

Replace `onx.example.com` with your own domain. Point its DNS record to your server, configure TLS/HTTPS on port 443, and reverse-proxy HTTP requests to the ONX process (default HTTP listener `:8088`). If you use ODC voice relay, allow and forward UDP port `:8089` too. Keep the ONX state file on persistent storage.

The ONX process supports these environment variables:

```sh
SYNQ_HTTP_ADDR=':8088'
SYNQ_VOICE_ADDR=':8089'
SYNQ_ENROLLMENT_KEY='a-long-random-server-secret'
SYNQ_STATE_FILE='./data/onx-state.json'
```

The ONX source and server run instructions are in [server/onx](../../server/onx/README.md).

**There is no public hosted ONX address supplied by this repository.** You must deploy your own server or obtain a base URL from the operator of a server you are authorized to use. Do not use `localhost` in a released mobile app unless the ONX server is actually running on that same device.

## 3. Enroll devices securely

Each installation needs:
- A unique device ID, for example `synq:android-<random-id>`.
- A bearer token issued by your ONX server.
- The ONX base URL.

Enrollment uses `POST /v1/enroll` with `id`, `publicKey` and `enrollmentKey`. Do this through your trusted backend or controlled provisioning process. **Never put `SYNQ_ENROLLMENT_KEY` in the Android app.** The server returns `deviceId` and `token`; deliver the per-device token securely to the app and do not log it or commit it to source control.

## 4. Send and receive ONX messages

The Android messaging class is `SynqOnxMessaging`. Its network methods are synchronous, so call them on a background dispatcher/thread—not on Android's main/UI thread.

Example using Kotlin coroutines:

```kotlin
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.lifecycleScope
import dev.synq.android.SynqOnxMessaging
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : AppCompatActivity() {
    // Obtain these values securely from your backend.
    private val onxBaseUrl = "https://onx.example.com"
    private val deviceId = "synq:android-device-123"
    private val deviceToken = BuildConfig.SYNQ_DEVICE_TOKEN

    private lateinit var onx: SynqOnxMessaging

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        onx = SynqOnxMessaging(
            baseUrl = onxBaseUrl,
            deviceId = deviceId,
            token = deviceToken
        )

        lifecycleScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    // Send to the recipient's enrolled device ID.
                    onx.sendMessage(
                        to = "synq:recipient-device-id",
                        text = "Hello from Android"
                    )

                    // Poll once for messages waiting for this device.
                    val messages = onx.pollOnce()

                    // Process/store messages before acknowledging them.
                    messages.forEach { message ->
                        android.util.Log.d(
                            "Synq",
                            "Received ONX envelope: ${message.optString("id")}"
                        )
                    }

                    onx.acknowledge(
                        messages.map { it.optString("id") }
                            .filter { it.isNotBlank() }
                    )
                }
            } catch (error: Exception) {
                android.util.Log.e("Synq", "ONX request failed", error)
            }
        }
    }
}
```

The example logs only the envelope ID. In a real app, deliver message content to your app's data layer and UI, handle duplicate delivery safely, and avoid logging message text, bearer tokens or encryption keys. Poll at a sensible interval while the app is active; do not create an aggressive permanent polling loop.

### Current Android ONX methods

```kotlin
val onx = SynqOnxMessaging(baseUrl, deviceId, token)

onx.sendMessage(to, text)
val incoming = onx.pollOnce()
onx.acknowledge(listOf("processed-message-id"))
```

The source also contains encrypted-message helpers (`sendEncryptedMessage` and `decryptMessage`) and encrypted attachment helpers. Encrypted messaging requires a securely established 32-byte conversation key; do not invent, hard-code or share session keys. Review the SGN documentation and test interoperability before shipping encrypted communication.

## 5. Device configuration

The lightweight configuration model is:

```kotlin
import dev.synq.android.SynqAndroid
import dev.synq.android.SynqAndroidConfig

val version = SynqAndroid.VERSION // 4.11.0

val config = SynqAndroidConfig(
    baseUrl = "https://onx.example.com",
    deviceId = "synq:android-device-123",
    accessToken = deviceToken
)
```

This configuration object stores and validates configuration values. It does not create a network connection by itself. Use `SynqOnxMessaging` for the ONX messaging operations shown above.

## 6. Resource usage

Synq does not run a permanent media engine merely because its AAR is included in an app. When your app is idle and is not polling, sending data, capturing audio/video or running a call, Synq has no continuous media-processing loop to perform. ONX messaging does not require GPU acceleration.

Do not interpret this as zero resource usage. Any active networking, JSON processing, encryption and polling uses some CPU, RAM, battery and data. Camera capture, audio processing, H.264/Opus encoding and active calls can use more. Actual use depends on message size, polling interval, call quality, hardware and the host app. Stop sessions and release camera/audio/codec resources when they are no longer needed. No measured benchmark is currently published to guarantee a specific RAM, CPU or GPU footprint.

## 7. Android implementation status

The Android source contains ONX messaging methods, encrypted-message and attachment helpers, codec/capture and QoS source files. This documentation describes available source APIs; it is not proof that the entire Android audio/video call pipeline is production-ready or interoperable on every device. Validate the exact AAR you publish with device tests, backend integration tests and cross-platform tests against Web and iOS. The Android package should not be advertised as feature-identical to Web/iOS until those tests pass.
