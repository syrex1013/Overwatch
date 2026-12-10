import type { CoverageMapData, Landmark } from '@/lib/types';

export type FeatureCollection = {
  type: 'FeatureCollection';
  features: {
    type: 'Feature';
    properties: Record<string, string | number>;
    geometry:
      | { type: 'Polygon'; coordinates: number[][][] }
      | { type: 'Point'; coordinates: number[] };
  }[];
};

/** Density 0..1 on a log scale, matching the old canvas heatmap. */
export function cellDensity(count: number, maxCount: number): number {
  if (!(count > 0) || !(maxCount > 0)) return 0;
  return Math.min(1, Math.log1p(count) / Math.log1p(maxCount));
}

export function cellColor(t: number): string {
  const alpha = Math.round((0.22 + Math.min(1, Math.max(0, t)) * 0.68) * 100) / 100;
  return `rgba(34, 211, 238, ${alpha})`;
}

/**
 * Coverage cells as square polygons in degrees. Latitude half-size is
 * cellDegrees/2; longitude half-size is widened by 1/cos(lat) so cells
 * stay square in meters rather than stretched at Polish latitudes.
 */
export function cellsToGeoJSON(map: CoverageMapData): FeatureCollection {
  const maxCount = Math.max(1, ...map.cells.map((c) => c.count));
  const halfLat = map.cellDegrees / 2;
  return {
    type: 'FeatureCollection',
    features: map.cells.map((cell) => {
      const cos = Math.max(0.05, Math.cos((cell.latitude * Math.PI) / 180));
      const halfLon = halfLat / cos;
      const { longitude: lon, latitude: lat } = cell;
      const ring: number[][] = [
        [lon - halfLon, lat - halfLat],
        [lon + halfLon, lat - halfLat],
        [lon + halfLon, lat + halfLat],
        [lon - halfLon, lat + halfLat],
        [lon - halfLon, lat - halfLat],
      ];
      return {
        type: 'Feature' as const,
        properties: { count: cell.count, t: cellDensity(cell.count, maxCount), color: cellColor(cellDensity(cell.count, maxCount)) },
        geometry: { type: 'Polygon' as const, coordinates: [ring] },
      };
    }),
  };
}

export function landmarksToGeoJSON(landmarks: Landmark[]): FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: landmarks
      .filter((lm) => Number.isFinite(lm.latitude) && Number.isFinite(lm.longitude))
      .map((lm) => ({
        type: 'Feature' as const,
        properties: {
          name: lm.name,
          references: lm.references ?? 0,
          queries: lm.queries ?? 0,
        },
        geometry: { type: 'Point' as const, coordinates: [lm.longitude!, lm.latitude!] },
      })),
};
}
