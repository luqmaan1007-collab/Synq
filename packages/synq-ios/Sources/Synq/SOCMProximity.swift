import Foundation

/// Optional coordinate-based proximity measurement for SOCM's 15 km offline policy.
/// The host app supplies coordinates after obtaining any required location authorization.
public enum SOCMProximity {
    public static let maxOfflineDistanceMeters: Double = 15_000
    private static let earthRadiusMeters = 6_371_008.8

    public struct Point {
        public let latitude: Double
        public let longitude: Double

        public init(latitude: Double, longitude: Double) throws {
            guard latitude.isFinite, longitude.isFinite,
                  (-90...90).contains(latitude), (-180...180).contains(longitude) else {
                throw SOCMProximityError.invalidCoordinate
            }
            self.latitude = latitude
            self.longitude = longitude
        }
    }

    public static func distanceMeters(_ a: Point, _ b: Point) -> Double {
        let lat1 = a.latitude * .pi / 180
        let lat2 = b.latitude * .pi / 180
        let dLat = (b.latitude - a.latitude) * .pi / 180
        let dLon = (b.longitude - a.longitude) * .pi / 180
        let h = pow(sin(dLat / 2), 2) + cos(lat1) * cos(lat2) * pow(sin(dLon / 2), 2)
        return 2 * earthRadiusMeters * asin(sqrt(min(1, max(0, h))))
    }

    public static func isWithinOfflineRange(_ a: Point, _ b: Point) -> Bool {
        distanceMeters(a, b) <= maxOfflineDistanceMeters
    }

    public static func requireWithinOfflineRange(_ a: Point, _ b: Point) throws {
        let distance = distanceMeters(a, b)
        guard distance <= maxOfflineDistanceMeters else {
            throw SOCMProximityError.outsideLimit(distanceMeters: distance)
        }
    }
}

public enum SOCMProximityError: Error {
    case invalidCoordinate
    case outsideLimit(distanceMeters: Double)
}
