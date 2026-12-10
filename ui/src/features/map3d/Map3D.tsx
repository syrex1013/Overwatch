import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';

maplibregl.setWorkerUrl(workerUrl);
import { Compass, Layers, Minus, Plus, RotateCcw } from 'lucide-react';
import type { Candidate } from '@/lib/types';
import { cn } from '@/lib/utils';
import { circlePolygon, confidenceColor, radiusToZoom } from './math';

export interface Map3DProps {
  candidates: Candidate[];
  selectedIndex: number;
  onSelect(index: number): void;
  className?: string;
  mode?: 'locate' | 'globe';
  onLoadError?(error?: unknown): void;
}

const STYLES = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  liberty: 'https://tiles.openfreemap.org/styles/liberty',
} as const;

function addBuildingsAndRings(map: maplibregl.Map) {
  const style = map.getStyle();
  if (!style) return;
  const labelLayer = style.layers?.find((l: maplibregl.LayerSpecification) => l.type === 'symbol' && (l.layout as Record<string, unknown> | undefined)?.['text-field'])?.id;

  if (!map.getLayer('raven-3d-buildings') && map.getSource('openmaptiles')) {
    map.addLayer(
      {
        id: 'raven-3d-buildings',
        source: 'openmaptiles',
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
      labelLayer,
    );
  }

  if (!map.getSource('raven-rings')) {
    map.addSource('raven-rings', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'raven-rings-fill',
      type: 'fill',
      source: 'raven-rings',
      paint: {
        'fill-color': ['get', 'color'],
        'fill-opacity': ['case', ['get', 'selected'], 0.16, 0.06],
      },
    });
    map.addLayer({
      id: 'raven-rings-line',
      type: 'line',
      source: 'raven-rings',
      paint: {
        'line-color': ['get', 'color'],
        'line-width': ['case', ['get', 'selected'], 2.2, 1.2],
        'line-opacity': ['case', ['get', 'selected'], 0.9, 0.45],
      },
    });
  }
}

export function Map3D({ candidates, selectedIndex, onSelect, className, mode = 'locate', onLoadError }: Map3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  const [styleKey, setStyleKey] = useState<'dark' | 'liberty'>('dark');
  const [isometric, setIsometric] = useState(true);
  const [ready, setReady] = useState(false);
  const readyRef = useRef(false);
  const [failed, setFailed] = useState(false);
  const [hud, setHud] = useState({ lat: 51.2475, lon: 22.5663, zoom: 15.8, pitch: 58 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    readyRef.current = false;

    const first = candidates.find((c) => typeof c.latitude === 'number' && typeof c.longitude === 'number');
    const center: [number, number] = first ? [first.longitude!, first.latitude!] : [15.5, 49.0];
    const initialZoom = mode === 'globe' ? (first ? Math.min(14.5, radiusToZoom(first.radius)) : 2.1) : (first ? radiusToZoom(first.radius) : 4.2);

    const map = new maplibregl.Map({
      container: el,
      style: STYLES[styleKey],
      center,
      zoom: initialZoom,
      pitch: mode === 'globe' && !first ? 12 : 58,
      bearing: -22,
      attributionControl: false,
      canvasContextAttributes: { antialias: true },
    });
    mapRef.current = map;

    const syncHud = () => {
      const c = map.getCenter();
      setHud({ lat: c.lat, lon: c.lng, zoom: map.getZoom(), pitch: map.getPitch() });
    };

    map.on('style.load', () => {
      readyRef.current = true;
      if (mode === 'globe') {
        map.setProjection({ type: 'globe' });
      }
      addBuildingsAndRings(map);
      setReady(true);
      syncHud();
    });
    map.on('move', syncHud);
    map.on('error', (e: { error?: unknown }) => {
      if (!readyRef.current && e?.error) {
        setFailed(true);
        onLoadError?.(e.error);
      }
    });

    const ro = new ResizeObserver(() => map.resize());
    ro.observe(el);

    return () => {
      ro.disconnect();
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, [styleKey, mode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;

    const valid = candidates
      .map((c, index) => ({ c, index }))
      .filter(({ c }) => typeof c.latitude === 'number' && typeof c.longitude === 'number');

    const src = map.getSource('raven-rings') as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData({
        type: 'FeatureCollection',
        features: valid.map(({ c, index }) => ({
          type: 'Feature',
          properties: { selected: index === selectedIndex, color: confidenceColor(c.confidence) },
          geometry: { type: 'Polygon', coordinates: [circlePolygon(c.latitude!, c.longitude!, c.radius ?? 250)] },
        })),
      });
    }

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = valid.map(({ c, index }) => {
      const active = index === selectedIndex;
      const color = confidenceColor(c.confidence);
      const root = document.createElement('button');
      root.type = 'button';
      root.title = c.place ?? `Candidate ${index + 1}`;
      root.className = cn(
        'group relative flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border-2 text-[11px] font-bold shadow-lg transition-transform hover:scale-110',
        active ? 'scale-115 border-white text-bg' : 'border-white/70 bg-[#121218]/90 text-fg',
      );
      if (active) root.style.backgroundColor = color;
      if (active) {
        const ring = document.createElement('span');
        ring.className = 'pointer-events-none absolute -inset-2 animate-ping rounded-full opacity-35';
        ring.style.backgroundColor = color;
        root.appendChild(ring);
      }
      const label = document.createElement('span');
      label.textContent = String(index + 1);
      root.appendChild(label);
      root.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onSelectRef.current(index);
      });

      return new maplibregl.Marker({ element: root, anchor: 'center' })
        .setLngLat([c.longitude!, c.latitude!])
        .addTo(map);
    });

    const target = candidates[selectedIndex];
    if (target && typeof target.latitude === 'number' && typeof target.longitude === 'number') {
      map.flyTo({
        center: [target.longitude, target.latitude],
        zoom: radiusToZoom(target.radius),
        pitch: isometric ? 58 : 0,
        bearing: isometric ? -22 : 0,
        duration: 950,
        essential: true,
      });
    }
  }, [candidates, selectedIndex, ready, isometric]);

  const toggle3D = () => {
    const next = !isometric;
    setIsometric(next);
    mapRef.current?.easeTo({ pitch: next ? 60 : 0, bearing: next ? -22 : 0, duration: 500 });
  };

  const resetView = () => {
    const target = candidates[selectedIndex] ?? candidates.find((c) => typeof c.latitude === 'number');
    if (target && typeof target.latitude === 'number' && typeof target.longitude === 'number') {
      mapRef.current?.flyTo({
        center: [target.longitude, target.latitude],
        zoom: radiusToZoom(target.radius),
        pitch: isometric ? 58 : 0,
        bearing: isometric ? -22 : 0,
        duration: 700,
      });
    } else {
      mapRef.current?.easeTo({ pitch: isometric ? 58 : 0, bearing: 0, duration: 500 });
    }
  };

  return (
    <div className={cn('relative h-full w-full overflow-hidden bg-[#0a0b0e]', className)}>
      <div ref={containerRef} className="h-full w-full" />

      {failed && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0a0b0e]/90 p-6 text-center">
          <p className="text-sm font-medium text-fg">3D map tiles unavailable offline</p>
          <p className="max-w-sm text-xs text-muted">Could not reach tiles.openfreemap.org. Switch to Flat view for the local vector canvas.</p>
        </div>
      )}

      {/* Bottom-left coordinate HUD */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-3 rounded-md border border-white/10 bg-[#0d0e12]/85 px-2.5 py-1 font-mono text-[11px] text-muted backdrop-blur-md">
        <span>{hud.lat.toFixed(5)}, {hud.lon.toFixed(5)}</span>
        <span className="text-border">|</span>
        <span>Z {hud.zoom.toFixed(1)}</span>
        <span className="hidden sm:inline text-border">|</span>
        <span className="hidden sm:inline">PITCH {Math.round(hud.pitch)}°</span>
      </div>

      {/* Bottom-right Raven-style vertical map controls */}
      <div className="absolute bottom-3 right-3 flex flex-col gap-1.5">
        <div className="flex flex-col overflow-hidden rounded-lg border border-white/10 bg-[#141418]/95 shadow-xl backdrop-blur-md">
          <button type="button" onClick={resetView} title="Reset bearing & focus" aria-label="Reset bearing"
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
          <button type="button" onClick={toggle3D} title={isometric ? 'Switch to 2D top-down' : 'Switch to 3D isometric'} aria-label="Toggle 3D buildings"
            className={cn('flex h-8 w-8 cursor-pointer items-center justify-center font-mono text-[10px] font-bold transition-colors hover:bg-white/10',
              isometric ? 'text-accent' : 'text-muted')}>
            {isometric ? '3D' : '2D'}
          </button>
        </div>

        <button type="button" onClick={() => setStyleKey((s) => (s === 'dark' ? 'liberty' : 'dark'))}
          title="Switch map theme" aria-label="Switch map theme"
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-[#141418]/95 text-muted shadow-xl backdrop-blur-md transition-colors hover:bg-white/10 hover:text-fg">
          {styleKey === 'dark' ? <Layers size={15} /> : <RotateCcw size={15} />}
        </button>
      </div>
    </div>
  );
}
