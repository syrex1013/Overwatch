import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Compass, Layers, Minus, Plus, RotateCcw } from 'lucide-react';
import { add3DBuildings, BUILDINGS_LAYER_ID, MAP_STYLES, type MapStyleKey } from '@/features/map3d/basemap';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';
import type { CoverageMapData, Landmark } from '@/lib/types';
import { cellDensity, cellsToGeoJSON, landmarksToGeoJSON } from './coverageGeo';

maplibregl.setWorkerUrl(workerUrl);

const CELLS_SOURCE = 'coverage-cells';
const CELLS_LAYER = 'coverage-cells-fill';
const CELLS_LINE_LAYER = 'coverage-cells-line';
const LANDMARKS_SOURCE = 'coverage-landmarks';
const LANDMARKS_LAYER = 'coverage-landmarks-circle';
const DEFAULT_CENTER: [number, number] = [22.5663, 51.2475];
const BUILDING_ZOOM = 14;

function centerOf(map: CoverageMapData | null | undefined, landmarks: Landmark[]): [number, number] {
  if (map?.bounds) {
    return [(map.bounds.west + map.bounds.east) / 2, (map.bounds.south + map.bounds.north) / 2];
  }
  const first = landmarks.find((lm) => Number.isFinite(lm.latitude) && Number.isFinite(lm.longitude));
  return first ? [first.longitude!, first.latitude!] : DEFAULT_CENTER;
}

/**
 * Coverage on the shared basemap: same roads, labels, and 3D buildings as
 * the main Locate map, with the density grid and landmarks layered on top.
 * Falls back to the original local canvas heatmap if vector tiles are
 * unreachable (offline), so coverage data is never hidden by a tile outage.
 */
export function CoverageMap({ map, landmarks }: { map: CoverageMapData | null | undefined; landmarks: Landmark[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const dataRef = useRef({ map, landmarks });
  dataRef.current = { map, landmarks };

  const [styleKey, setStyleKey] = useState<MapStyleKey>('dark');
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [iso, setIso] = useState(true);
  const [hud, setHud] = useState({ lat: 51.2475, lon: 22.5663, zoom: 13.2, pitch: 58 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    readyRef.current = false;
    const { map: data, landmarks: lms } = dataRef.current;

    const maplibre = new maplibregl.Map({
      container: el,
      style: MAP_STYLES[styleKey],
      center: centerOf(data, lms),
      zoom: BUILDING_ZOOM,
      pitch: 58,
      bearing: -22,
      attributionControl: false,
      canvasContextAttributes: { antialias: true },
    });
    mapRef.current = maplibre;

    const syncHud = () => {
      const c = maplibre.getCenter();
      setHud({ lat: c.lat, lon: c.lng, zoom: maplibre.getZoom(), pitch: maplibre.getPitch() });
    };

    const fitExtent = (duration: number) => {
      const b = dataRef.current.map?.bounds;
      if (!b) return;
      maplibre.fitBounds([[b.west, b.south], [b.east, b.north]], {
        padding: 28,
        pitch: 58,
        bearing: -22,
        duration,
      });
    };

    maplibre.on('style.load', () => {
      const { map: d, landmarks: l } = dataRef.current;

      // Buildings first (below labels), then the density fill just beneath
      // them at ground level, then landmarks on top.
      add3DBuildings(maplibre);

      if (!maplibre.getSource(CELLS_SOURCE)) {
        maplibre.addSource(CELLS_SOURCE, {
          type: 'geojson',
          data: d?.cells?.length ? cellsToGeoJSON(d) : { type: 'FeatureCollection', features: [] },
        });
        maplibre.addLayer(
          {
            id: CELLS_LAYER,
            type: 'fill',
            source: CELLS_SOURCE,
            paint: {
              'fill-color': ['interpolate', ['linear'], ['get', 't'], 0, 'rgba(34, 211, 238, 0.1)', 1, 'rgba(34, 211, 238, 0.55)'],
              'fill-opacity': 1,
            },
          },
          BUILDINGS_LAYER_ID,
        );
        maplibre.addLayer(
          {
            id: CELLS_LINE_LAYER,
            type: 'line',
            source: CELLS_SOURCE,
            paint: { 'line-color': 'rgba(34, 211, 238, 0.25)', 'line-width': 0.6 },
          },
          BUILDINGS_LAYER_ID,
        );
      }

      if (!maplibre.getSource(LANDMARKS_SOURCE)) {
        maplibre.addSource(LANDMARKS_SOURCE, { type: 'geojson', data: landmarksToGeoJSON(l) });
        maplibre.addLayer({
          id: LANDMARKS_LAYER,
          type: 'circle',
          source: LANDMARKS_SOURCE,
          paint: {
            'circle-radius': 6,
            'circle-color': '#22c55e',
            'circle-stroke-color': '#ffffff',
            'circle-stroke-width': 1.5,
          },
        });
      }

      // Frame the full data extent, then move in until buildings appear.
      if (d?.bounds) {
        fitExtent(0);
        if (maplibre.getZoom() < BUILDING_ZOOM) maplibre.zoomTo(BUILDING_ZOOM, { duration: 0 });
      }

      readyRef.current = true;
      setReady(true);
      syncHud();
    });
    maplibre.on('move', syncHud);
    maplibre.on('error', (e: { error?: unknown }) => {
      if (!readyRef.current && e?.error) setFailed(true);
    });

    const onLandmarkClick = (e: maplibregl.MapLayerMouseEvent) => {
      const f = e.features?.[0];
      if (!f) return;
      const p = f.properties as { name?: string; references?: number; queries?: number };
      new maplibregl.Popup({ offset: 12, closeButton: false })
        .setLngLat(e.lngLat)
        .setHTML(
          `<div style="font-family:system-ui,sans-serif;color:#e6edf3">` +
            `<div style="font-size:12px;font-weight:600">${String(p.name ?? 'Landmark').replace(/[<>&"]/g, '')}</div>` +
            `<div style="font-size:11px;opacity:.7">${p.references ?? 0} reference photos · ${p.queries ?? 0} queries</div></div>`,
        )
        .addTo(maplibre);
    };
    const onLandmarkHover = (e: maplibregl.MapLayerMouseEvent) => {
      maplibre.getCanvas().style.cursor = e.features?.length ? 'pointer' : '';
    };
    maplibre.on('click', 'coverage-landmarks-circle', onLandmarkClick);
    maplibre.on('mousemove', 'coverage-landmarks-circle', onLandmarkHover);

    const ro = new ResizeObserver(() => maplibre.resize());
    ro.observe(el);

    return () => {
      ro.disconnect();
      maplibre.off('click', 'coverage-landmarks-circle', onLandmarkClick);
      maplibre.off('mousemove', 'coverage-landmarks-circle', onLandmarkHover);
      maplibre.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, [styleKey]);

  // Push new coverage/landmark data into the live sources.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    const cells = m.getSource(CELLS_SOURCE) as maplibregl.GeoJSONSource | undefined;
    if (cells) cells.setData(map?.cells?.length ? cellsToGeoJSON(map) : { type: 'FeatureCollection', features: [] });
    const lms = m.getSource(LANDMARKS_SOURCE) as maplibregl.GeoJSONSource | undefined;
    if (lms) lms.setData(landmarksToGeoJSON(landmarks));
  }, [map, landmarks, ready]);

  const fitExtent = () => {
    const b = map?.bounds;
    const m = mapRef.current;
    if (!m || !b) return;
    m.fitBounds([[b.west, b.south], [b.east, b.north]], { padding: 28, pitch: iso ? 58 : 0, bearing: iso ? -22 : 0, duration: 700 });
  };

  const toggleIso = () => {
    const next = !iso;
    setIso(next);
    mapRef.current?.easeTo({ pitch: next ? 58 : 0, bearing: next ? -22 : 0, duration: 500 });
  };

  if (failed) {
    return (
      <div className="space-y-2">
        <p className="font-mono text-[10px] uppercase tracking-wider text-muted">
          Vector tiles unreachable — showing local coverage canvas
        </p>
        <CanvasCoverageMap map={map} landmarks={landmarks} />
      </div>
    );
  }

  return (
    <div className="relative h-[340px] w-full overflow-hidden rounded-lg border border-border bg-[#0a0b0e]">
      <div ref={containerRef} className="h-full w-full" />

      {!ready && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0a0b0e]/80" role="status" aria-label="Loading coverage map">
          <Spinner size={22} className="text-accent" />
          <p className="text-xs text-muted">Loading basemap, roads and 3D buildings…</p>
        </div>
      )}

      <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-3 rounded-md border border-white/10 bg-[#0d0e12]/85 px-2.5 py-1.5 font-mono text-[10px] text-muted">
        <span className="flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-[2px] bg-cyan-400/70" aria-hidden="true" /> Photo density</span>
        <span className="flex items-center gap-1.5"><i className="h-2 w-2 rounded-full bg-[#22c55e]" aria-hidden="true" /> Landmark</span>
        <span className="hidden sm:inline">Cell = {map?.cellDegrees ? `${Math.round(map.cellDegrees * 111320)} m` : '—'}</span>
      </div>

      <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-3 rounded-md border border-white/10 bg-[#0d0e12]/85 px-2.5 py-1 font-mono text-[11px] text-muted">
        <span>{hud.lat.toFixed(5)}, {hud.lon.toFixed(5)}</span>
        <span className="text-border">|</span>
        <span>Z {hud.zoom.toFixed(1)}</span>
        <span className="hidden text-border sm:inline">|</span>
        <span className="hidden sm:inline">PITCH {Math.round(hud.pitch)}°</span>
      </div>

      <div className="absolute bottom-3 right-3 flex flex-col gap-1.5">
        <div className="flex flex-col overflow-hidden rounded-lg border border-white/10 bg-[#141418]/95 shadow-xl">
          <button type="button" onClick={fitExtent} title="Fit full coverage extent" aria-label="Fit full coverage extent"
            className="flex h-8 w-8 cursor-pointer items-center justify-center border-b border-white/10 text-muted transition-colors hover:bg-white/10 hover:text-fg">
            <Compass size={15} />
          </button>
          <button type="button" onClick={() => mapRef.current?.zoomIn({ duration: 250 })} title="Zoom in" aria-label="Zoom in"
            className="flex h-8 w-8 cursor-pointer items-center justify-center border-b border-white/10 text-muted transition-colors hover:bg-white/10 hover:text-fg">
            <Plus size={15} />
          </button>
          <button type="button" onClick={() => mapRef.current?.zoomOut({ duration: 250 })} title="Zoom out" aria-label="Zoom out"
            className="flex h-8 w-8 cursor-pointer items-center justify-center border-b border-white/10 text-muted transition-colors hover:bg-white/10 hover:text-fg">
            <Minus size={15} />
          </button>
          <button type="button" onClick={toggleIso} title={iso ? 'Switch to 2D top-down' : 'Switch to 3D isometric'} aria-label="Toggle 3D buildings"
            className={cn('flex h-8 w-8 cursor-pointer items-center justify-center font-mono text-[10px] font-bold transition-colors hover:bg-white/10', iso ? 'text-accent' : 'text-muted')}>
            {iso ? '3D' : '2D'}
          </button>
        </div>
        <button type="button" onClick={() => setStyleKey((s) => (s === 'dark' ? 'liberty' : 'dark'))}
          title="Switch map theme" aria-label="Switch map theme"
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-[#141418]/95 text-muted shadow-xl transition-colors hover:bg-white/10 hover:text-fg">
          {styleKey === 'dark' ? <Layers size={15} /> : <RotateCcw size={15} />}
        </button>
      </div>
    </div>
  );
}

/** Original offline canvas heatmap, kept only for the tiles-unreachable fallback. */
function CanvasCoverageMap({ map, landmarks }: { map: CoverageMapData | null | undefined; landmarks: Landmark[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !map?.cells?.length) return;

    const draw = () => {
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      ctx.fillStyle = '#09090b';
      ctx.fillRect(0, 0, width, height);

      const { west, south, east, north } = map.bounds;
      const pad = 20;
      const spanLon = Math.max(0.001, east - west);
      const spanLat = Math.max(0.001, north - south);
      const px = (lon: number) => pad + ((lon - west) / spanLon) * (width - pad * 2);
      const py = (lat: number) => height - pad - ((lat - south) / spanLat) * (height - pad * 2);

      const maxCount = Math.max(1, ...map.cells.map((c) => c.count));
      const cellW = Math.max(4, ((map.cellDegrees / spanLon) * (width - pad * 2)));
      const cellH = Math.max(4, ((map.cellDegrees / spanLat) * (height - pad * 2)));

      for (const cell of map.cells) {
        const t = cellDensity(cell.count, maxCount);
        ctx.fillStyle = `rgba(34, 211, 238, ${0.15 + t * 0.75})`;
        ctx.fillRect(px(cell.longitude) - cellW / 2, py(cell.latitude) - cellH / 2, cellW, cellH);
      }

      for (const lm of landmarks) {
        if (typeof lm.latitude !== 'number' || typeof lm.longitude !== 'number') continue;
        const x = px(lm.longitude);
        const y = py(lm.latitude);
        ctx.fillStyle = '#22c55e';
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [map, landmarks]);

  return <canvas ref={canvasRef} className="h-[300px] w-full rounded-lg border border-white/10 bg-[#09090b]" />;
}
