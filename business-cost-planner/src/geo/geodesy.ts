/** Spherical-Earth helpers. Accurate to about 0.5%, which is ample for city-scale distances. */
export interface LatLon {
  readonly lat: number;
  readonly lon: number;
}

const EARTH_RADIUS_M = 6_371_008.8;
const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;
const toDegrees = (radians: number): number => (radians * 180) / Math.PI;

/** Web Mercator cannot show the poles; the map and the inputs share this limit. */
export const MAX_LATITUDE = 85.05112878;

export function isValidLatLon(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
}

/** Brings any longitude into [-180, 180). */
export function wrapLongitude(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function distanceMeters(a: LatLon, b: LatLon): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLon = toRadians(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Points on a circle of constant ground distance, for drawing a radius on the map. */
export function geodesicCircle(center: LatLon, radiusMeters: number, steps = 72): LatLon[] {
  const angular = radiusMeters / EARTH_RADIUS_M;
  const lat1 = toRadians(center.lat);
  const lon1 = toRadians(center.lon);
  return Array.from({ length: steps }, (_, index) => {
    const bearing = (2 * Math.PI * index) / steps;
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(bearing));
    const lon2 =
      lon1 +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angular) * Math.cos(lat1),
        Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
      );
    return { lat: toDegrees(lat2), lon: toDegrees(lon2) };
  });
}

/** Normalised Web Mercator: the world is the unit square, y grows southwards. */
export function project(point: LatLon): { x: number; y: number } {
  const lat = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, point.lat));
  const sin = Math.sin(toRadians(lat));
  return { x: (point.lon + 180) / 360, y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI) };
}

export function unproject(x: number, y: number): LatLon {
  const lat = toDegrees(2 * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - Math.PI / 2);
  return { lat, lon: wrapLongitude(x * 360 - 180) };
}
