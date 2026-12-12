import Foundation
import CoreLocation

/// Consent-gated geographic proximity check for SOCM's 15 km policy.
/// The application must add NSLocationWhenInUseUsageDescription to its Info.plist.
public final class SOCMProximity: NSObject, CLLocationManagerDelegate {
    public struct Point {
        public let latitude: Double
        public let longitude: Double
        public init(latitude: Double, longitude: Double) {
            self.latitude = latitude
            self.longitude = longitude
        }
    }

    private let manager = CLLocationManager()
    private let maxDistanceMeters: CLLocationDistance
    public var onLocation: ((Point?) -> Void)?

    public init(maxDistanceMeters: CLLocationDistance = 15_000) {
        self.maxDistanceMeters = maxDistanceMeters
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
    }

    public var hasLocationPermission: Bool {
        let status = manager.authorizationStatus
        return status == .authorizedWhenInUse || status == .authorizedAlways
    }

    /// Must be called from an app UI flow after explaining why location is needed.
    public func requestPermission() {
        if hasLocationPermission {
            manager.requestLocation()
        } else {
            manager.requestWhenInUseAuthorization()
        }
    }

    public func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if hasLocationPermission {
            manager.requestLocation()
        } else if manager.authorizationStatus == .denied || manager.authorizationStatus == .restricted {
            onLocation?(nil)
        }
    }

    public func requestCurrentPoint() {
        guard hasLocationPermission else { onLocation?(nil); return }
        manager.requestLocation()
    }

    public func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let location = locations.last,
              abs(location.timestamp.timeIntervalSinceNow) <= 60,
              location.horizontalAccuracy >= 0,
              location.horizontalAccuracy <= 1_000 else { onLocation?(nil); return }
        onLocation?(Point(latitude: location.coordinate.latitude, longitude: location.coordinate.longitude))
    }

    public func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        onLocation?(nil)
    }

    public func distanceMeters(from local: Point, to remote: Point) -> CLLocationDistance {
        let a = CLLocation(latitude: local.latitude, longitude: local.longitude)
        let b = CLLocation(latitude: remote.latitude, longitude: remote.longitude)
        return a.distance(from: b)
    }

    /// Unknown coordinates fail closed. The remote peer must explicitly share its coordinates.
    public func isWithinRange(local: Point?, remote: Point?) -> Bool {
        guard let local, let remote else { return false }
        return distanceMeters(from: local, to: remote) <= maxDistanceMeters
    }
}
