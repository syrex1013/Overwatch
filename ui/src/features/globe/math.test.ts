import { describe, expect, it } from 'vitest';
import { formatLatLon, greatCircle, latLonToVector, normLon, ringAngle, vectorToLatLon } from './math';

describe('globe math', () => {
  it('round-trips lat/lon', () => {
    for (const [la, lo] of [[51.2, 22.5], [-33, -70], [0, 179]]) {
      const r = vectorToLatLon(latLonToVector(la, lo));
      expect(r.lat).toBeCloseTo(la, 6);
      expect(r.lon).toBeCloseTo(lo, 6);
    }
  });
  it('places lon0 on +Z and north on +Y', () => {
    const v = latLonToVector(0, 0);
    expect(v.z).toBeCloseTo(1);
    expect(latLonToVector(90, 0).y).toBeCloseTo(1);
  });
  it('normalises longitude', () => {
    expect(normLon(190)).toBeCloseTo(-170);
    expect(normLon(-190)).toBeCloseTo(170);
  });
  it('great circle ends at endpoints and arcs above surface', () => {
    const pts = greatCircle({ lat: 0, lon: 0 }, { lat: 0, lon: 90 }, 10);
    expect(pts).toHaveLength(11);
    expect(pts[0].length()).toBeGreaterThan(0.99);
    expect(pts[5].length()).toBeGreaterThan(1.05);
  });
  it('clamps ring angle and formats', () => {
    expect(ringAngle(1)).toBeCloseTo(0.012);
    expect(ringAngle(1e9)).toBeCloseTo(0.35);
    expect(formatLatLon(-1.5, 2)).toBe('1.500°S 2.000°E');
  });
});
