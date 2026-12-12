/** Geographic proximity helpers shared by browser, Android and iOS adapters. */
export type GeoPoint = Readonly<{ latitude: number; longitude: number }>;
export const SOCM_MAX_OFFLINE_DISTANCE_METERS = 15_000;

function validPoint(point: GeoPoint): boolean {
  return Number.isFinite(point.latitude) && Number.isFinite(point.longitude)
    && Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180;
}

/** Great-circle distance using the Haversine formula. */
export function distanceMeters(a: GeoPoint, b: GeoPoint): number {
  if (!validPoint(a) || !validPoint(b)) throw new RangeError("Invalid geographic coordinate");
  const rad = (degrees: number) => degrees * Math.PI / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const lat1 = rad(a.latitude);
  const lat2 = rad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Enforce the configured geographic ceiling after both peers explicitly share
 * fresh coordinates. This is not radio ranging and cannot guarantee a 15 km
 * wireless link; stale/missing coordinates must be treated as unknown/denied.
 */
export function isWithinSOCMOfflineRange(
  local: GeoPoint,
  remote: GeoPoint,
  maxMeters = SOCM_MAX_OFFLINE_DISTANCE_METERS
): boolean {
  if (!Number.isFinite(maxMeters) || maxMeters <= 0) throw new RangeError("maxMeters must be positive");
  return distanceMeters(local, remote) <= maxMeters;
}
