import { Vector3 } from 'three';

export const EARTH_RADIUS_M = 6371000;
const RAD = Math.PI / 180;

/** Lat/lon (deg) to a point on a sphere. lon 0 faces +Z, lon 90E faces +X (matches three SphereGeometry equirect UVs). */
export function latLonToVector(lat: number, lon: number, r = 1, out = new Vector3()): Vector3 {
  const phi = lat * RAD;
  const lam = lon * RAD;
  return out.set(r * Math.cos(phi) * Math.sin(lam), r * Math.sin(phi), r * Math.cos(phi) * Math.cos(lam));
}

export function vectorToLatLon(v: { x: number; y: number; z: number }): { lat: number; lon: number } {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  return { lat: Math.asin(v.y / len) / RAD, lon: Math.atan2(v.x, v.z) / RAD };
}

export function normLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Shortest signed longitude delta from a to b. */
export function lonDelta(a: number, b: number): number {
  return normLon(b - a);
}

/** Great-circle points between two unit-sphere lat/lon points, lifted by `lift` at the middle. */
export function greatCircle(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
  segments = 48,
  lift = 0.18,
): Vector3[] {
  const va = latLonToVector(a.lat, a.lon).normalize();
  const vb = latLonToVector(b.lat, b.lon).normalize();
  const omega = Math.acos(clamp(va.dot(vb), -1, 1));
  const pts: Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    let p: Vector3;
    if (omega < 1e-6) p = va.clone();
    else {
      const s = Math.sin(omega);
      p = va.clone().multiplyScalar(Math.sin((1 - t) * omega) / s).add(vb.clone().multiplyScalar(Math.sin(t * omega) / s));
    }
    const h = 1 + lift * Math.sin(Math.PI * t) * Math.min(1, omega / Math.PI + 0.15);
    pts.push(p.normalize().multiplyScalar(h * 1.002));
  }
  return pts;
}

/** Angular radius (unit sphere) of a ring for a radius in metres, clamped to stay visible. */
export function ringAngle(radiusM: number | undefined): number {
  const m = radiusM != null && Number.isFinite(radiusM) && radiusM > 0 ? radiusM : 5000;
  return clamp(m / EARTH_RADIUS_M, 0.012, 0.35);
}

export function markerSize(c: 'high' | 'medium' | 'low'): number {
  return c === 'high' ? 0.026 : c === 'medium' ? 0.02 : 0.015;
}

export function formatLatLon(lat: number, lon: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(3)}°${ns} ${Math.abs(lon).toFixed(3)}°${ew}`;
}

export function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}
