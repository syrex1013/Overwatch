/** Maps a candidate uncertainty radius (meters) to an appropriate MapLibre zoom level. */
export function radiusToZoom(radiusMeters?: number): number {
  const r = Math.max(25, radiusMeters ?? 350);
  if (r <= 120) return 16.8;
  if (r <= 350) return 15.8;
  if (r <= 900) return 14.6;
  if (r <= 3000) return 13.0;
  if (r <= 12000) return 11.2;
  if (r <= 50000) return 9.2;
  return 6.8;
}

/** Generates a closed GeoJSON Polygon ring approximating a circle of `radiusMeters` around (lat, lon). */
export function circlePolygon(lat: number, lon: number, radiusMeters: number, steps = 48): [number, number][] {
  const r = Math.max(15, radiusMeters);
  const dLat = r / 111_320;
  const dLon = dLat / Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  const ring: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    ring.push([lon + Math.cos(a) * dLon, lat + Math.sin(a) * dLat]);
  }
  return ring;
}

export function confidenceColor(confidence?: string): string {
  if (confidence === 'high') return '#22c55e';
  if (confidence === 'medium') return '#6366f1';
  return '#f5a524';
}
