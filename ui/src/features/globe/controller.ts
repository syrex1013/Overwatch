import { clamp, lonDelta, normLon } from './math';

export const MIN_DIST = 1.35;
export const MAX_DIST = 4.2;
export const DEFAULT_DIST = 3.25;

/** Mutable view state shared between r3f scene and HUD. */
export interface ViewState {
  lat: number;
  lon: number;
  dist: number;
  vLat: number;
  vLon: number;
  auto: boolean;
  dragging: boolean;
  moved: boolean;
  fly: { lat: number; lon: number; dist: number } | null;
}

export function createView(): ViewState {
  return { lat: 25, lon: 10, dist: DEFAULT_DIST, vLat: 0, vLon: 0, auto: true, dragging: false, moved: false, fly: null };
}

export function flyTo(v: ViewState, lat: number, lon: number, dist = 1.9) {
  v.fly = { lat, lon, dist };
  v.auto = false;
  v.vLat = v.vLon = 0;
}

export function reset(v: ViewState) {
  v.fly = { lat: 25, lon: 10, dist: DEFAULT_DIST };
  v.auto = true;
}

export function zoom(v: ViewState, factor: number) {
  v.fly = null;
  v.dist = clamp(v.dist * factor, MIN_DIST, MAX_DIST);
}

/** Advance one frame. dt in seconds. */
export function step(v: ViewState, dt: number) {
  if (v.fly) {
    const k = 1 - Math.exp(-dt * 4);
    v.lat += (v.fly.lat - v.lat) * k;
    v.lon = normLon(v.lon + lonDelta(v.lon, v.fly.lon) * k);
    v.dist += (v.fly.dist - v.dist) * k;
    if (Math.abs(v.fly.lat - v.lat) < 0.02 && Math.abs(lonDelta(v.lon, v.fly.lon)) < 0.02 && Math.abs(v.fly.dist - v.dist) < 0.005) v.fly = null;
    return;
  }
  if (v.dragging) return;
  if (v.auto) v.lon = normLon(v.lon + 4 * dt);
  v.lon = normLon(v.lon + v.vLon * dt);
  v.lat = clamp(v.lat + v.vLat * dt, -85, 85);
  const damp = Math.exp(-dt * 3);
  v.vLon *= damp;
  v.vLat *= damp;
  if (Math.abs(v.vLon) < 0.01) v.vLon = 0;
  if (Math.abs(v.vLat) < 0.01) v.vLat = 0;
}

/** Degrees of rotation per pixel scales with zoom so the surface follows the cursor. */
export function drag(v: ViewState, dx: number, dy: number, dt: number) {
  const scale = 0.1 * (v.dist - 1) / (DEFAULT_DIST - 1);
  const dLon = -dx * scale;
  const dLat = dy * scale;
  v.lon = normLon(v.lon + dLon);
  v.lat = clamp(v.lat + dLat, -85, 85);
  if (dt > 0) {
    v.vLon = dLon / dt * 0.6 + v.vLon * 0.4;
    v.vLat = dLat / dt * 0.6 + v.vLat * 0.4;
  }
}
