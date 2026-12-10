import type { Map as MapLibreMap } from 'maplibre-gl';

/**
 * The one basemap every map in the app shares: OpenFreeMap vector tiles
 * (roads, labels, POIs) plus extruded 3D buildings from the same source.
 * Main, Globe, Flat, and Coverage must all go through here so they look
 * and behave alike.
 */
export const MAP_STYLES = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  liberty: 'https://tiles.openfreemap.org/styles/liberty',
} as const;

export type MapStyleKey = keyof typeof MAP_STYLES;

export const BUILDINGS_LAYER_ID = 'raven-3d-buildings';
export const BUILDINGS_SOURCE = 'openmaptiles';

/** First symbol layer that carries text labels — buildings must sit below it. */
export function firstLabelLayerId(map: MapLibreMap): string | undefined {
  const style = map.getStyle();
  return style?.layers?.find(
    (l) => l.type === 'symbol' && (l.layout as Record<string, unknown> | undefined)?.['text-field'],
  )?.id;
}

/**
 * Add the shared 3D buildings layer. Idempotent. Inserted below labels
 * (and above any layers the caller added before calling this).
 */
export function add3DBuildings(map: MapLibreMap) {
  if (map.getLayer(BUILDINGS_LAYER_ID) || !map.getSource(BUILDINGS_SOURCE)) return;
  map.addLayer(
    {
      id: BUILDINGS_LAYER_ID,
      source: BUILDINGS_SOURCE,
      'source-layer': 'building',
      type: 'fill-extrusion',
      minzoom: 13,
      paint: {
        'fill-extrusion-color': [
          'interpolate',
          ['linear'],
          ['coalesce', ['get', 'render_height'], 10],
          0, '#161b24',
          25, '#1e2736',
          70, '#273549',
          140, '#334155',
        ],
        'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13, 0, 13.5, ['coalesce', ['get', 'render_height'], 8]],
        'fill-extrusion-base': ['interpolate', ['linear'], ['zoom'], 13, 0, 13.5, ['coalesce', ['get', 'render_min_height'], 0]],
        'fill-extrusion-opacity': 0.88,
      },
    },
    firstLabelLayerId(map),
  );
}
