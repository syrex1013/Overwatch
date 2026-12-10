import { describe, expect, it } from 'vitest';
import { cellColor, cellDensity, cellsToGeoJSON, landmarksToGeoJSON } from './coverageGeo';
import type { CoverageMapData } from '@/lib/types';

const MAP: CoverageMapData = {
  bounds: { west: 22.45, south: 51.14, east: 22.66, north: 51.3 },
  cellDegrees: 0.001458,
  cells: [
    { latitude: 51.2475, longitude: 22.5663, count: 1 },
    { latitude: 51.25, longitude: 22.57, count: 40 },
  ],
};

describe('coverageGeo', () => {
  it('scales density logarithmically and clamps to 0..1', () => {
    expect(cellDensity(0, 40)).toBe(0);
    expect(cellDensity(1, 40)).toBeLessThan(cellDensity(40, 40));
    expect(cellDensity(40, 40)).toBe(1);
    expect(cellDensity(400, 40)).toBe(1);
  });

  it('makes denser cells more opaque, within valid alpha range', () => {
    const lo = Number(cellColor(0).match(/[\d.]+\)$/)?.[0].slice(0, -1));
    const hi = Number(cellColor(1).match(/[\d.]+\)$/)?.[0].slice(0, -1));
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeGreaterThan(lo);
    expect(hi).toBeLessThanOrEqual(1);
  });

  it('builds closed square cell polygons wider in longitude than latitude', () => {
    const fc = cellsToGeoJSON(MAP);
    expect(fc.features).toHaveLength(2);
    const ring = (fc.features[0].geometry.coordinates as number[][][])[0];
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    const lonSpan = Math.abs(ring[1][0] - ring[0][0]);
    const latSpan = Math.abs(ring[2][1] - ring[0][1]);
    expect(latSpan).toBeCloseTo(MAP.cellDegrees, 6);
    expect(lonSpan).toBeGreaterThan(latSpan);
    expect(fc.features[1].properties.color).not.toBe(fc.features[0].properties.color);
  });

  it('keeps only landmarks with finite coordinates', () => {
    const fc = landmarksToGeoJSON([
      { name: 'Gate', latitude: 51.2475, longitude: 22.5663, references: 3, queries: 2 },
      { name: 'Nowhere' },
      { name: 'NaN', latitude: Number.NaN, longitude: 22 },
    ]);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0].properties.name).toBe('Gate');
    expect(fc.features[0].geometry.coordinates).toEqual([22.5663, 51.2475]);
  });
});
