package dev.synq.android

/**
 * Public entry point and immutable configuration for the Synq Android library.
 *
 * Network transports and call-session implementations are exposed by their
 * respective modules; this type intentionally does not claim to establish a
 * connection or provide encryption by itself.
 */
public object SynqAndroid {
    public const val VERSION: String = "4.11.0"
    public const val MIN_SDK: Int = 26
}

/** Configuration values shared by Synq Android integrations. */
public data class SynqAndroidConfig(
    val baseUrl: String,
    val deviceId: String,
    val accessToken: String,
) {
    init {
        require(baseUrl.startsWith("https://") || baseUrl.startsWith("http://")) {
            "baseUrl must be an absolute HTTP(S) URL"
        }
        require(deviceId.isNotBlank()) { "deviceId must not be blank" }
        require(accessToken.isNotBlank()) { "accessToken must not be blank" }
    }
}
