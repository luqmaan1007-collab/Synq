package dev.synq.android

import kotlin.math.*

/** Optional GPS-coordinate proximity measurement for SOCM's 15 km offline policy. */
public object SOCMProximity {
    public const val MAX_OFFLINE_DISTANCE_METERS: Double = 15_000.0
    private const val EARTH_RADIUS_METERS = 6_371_008.8

    public data class Point(val latitude: Double, val longitude: Double) {
        init {
            require(latitude.isFinite() && latitude in -90.0..90.0)
            require(longitude.isFinite() && longitude in -180.0..180.0)
        }
    }

    public fun distanceMeters(a: Point, b: Point): Double {
        val lat1 = Math.toRadians(a.latitude)
        val lat2 = Math.toRadians(b.latitude)
        val dLat = lat2 - lat1
        val dLon = Math.toRadians(b.longitude - a.longitude)
        val h = sin(dLat / 2).pow(2) + cos(lat1) * cos(lat2) * sin(dLon / 2).pow(2)
        return 2.0 * EARTH_RADIUS_METERS * asin(sqrt(h.coerceIn(0.0, 1.0)))
    }

    public fun isWithinOfflineRange(local: Point, remote: Point): Boolean =
        distanceMeters(local, remote) <= MAX_OFFLINE_DISTANCE_METERS

    public fun requireWithinOfflineRange(local: Point, remote: Point) {
        val distance = distanceMeters(local, remote)
        require(distance <= MAX_OFFLINE_DISTANCE_METERS) {
            "SOCM offline peer is outside the 15 km policy limit (" + distance.toLong() + " m)"
        }
    }
}
