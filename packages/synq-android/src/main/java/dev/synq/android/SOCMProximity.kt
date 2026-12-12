package dev.synq.android

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager

/** Consent-gated location measurement for SOCM's 15 km geographic policy. */
public class SOCMProximity(context: Context, private val maxDistanceMeters: Float = 15_000f) {
    private val app = context.applicationContext
    private val manager = app.getSystemService(Context.LOCATION_SERVICE) as LocationManager

    public data class Point(val latitude: Double, val longitude: Double)

    public fun hasLocationPermission(): Boolean =
        app.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
        app.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    /** Returns the best available cached position. The host app must request runtime location permission first. */
    @Suppress("MissingPermission", "DEPRECATION")
    public fun lastKnownPoint(): Point? {
        if (!hasLocationPermission()) return null
        val locations = manager.getProviders(true).mapNotNull { provider ->
            runCatching { manager.getLastKnownLocation(provider) }.getOrNull()
        }
        val best = locations.maxByOrNull { it.time } ?: return null
        if (System.currentTimeMillis() - best.time > MAX_LOCATION_AGE_MS || best.accuracy > MAX_HORIZONTAL_ACCURACY_METERS) return null
        return Point(best.latitude, best.longitude)
    }

    public fun distanceMeters(local: Point, remote: Point): Float {
        val result = FloatArray(1)
        Location.distanceBetween(local.latitude, local.longitude, remote.latitude, remote.longitude, result)
        return result[0]
    }

    /** Unknown/stale coordinates fail closed. Coordinates must be exchanged with peer consent. */
    public fun isWithinRange(local: Point?, remote: Point?): Boolean {
        if (local == null || remote == null) return false
        return distanceMeters(local, remote) <= maxDistanceMeters
    }

    private companion object {
        const val MAX_LOCATION_AGE_MS = 60_000L
        const val MAX_HORIZONTAL_ACCURACY_METERS = 1_000f
    }
}
