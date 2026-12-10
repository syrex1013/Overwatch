import { useEffect, useRef, useState } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { fetchRoads } from '@/lib/api';
import type { Candidate, Road } from '@/lib/types';

const MAJOR = /^(motorway|trunk|primary|secondary|tertiary)$/;
const PATH = /^(footway|pedestrian|path|cycleway|steps|track)$/;
const ZOOMS = [0.5, 1, 2, 4];

export function CandidateMapFallback({ candidate, matches }: { candidate: Candidate | null; matches: Candidate[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [zoomIdx, setZoomIdx] = useState(1);
  const [roads, setRoads] = useState<Road[] | null>(null);

  useEffect(() => {
    let alive = true;
    fetchRoads().then((data) => {
      if (!alive || !data?.roads) return;
      const indexed: Road[] = data.roads.map(([type, name, coords]) => {
        let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
        for (const [lon, lat] of coords) {
          if (lon < w) w = lon;
          if (lon > e) e = lon;
          if (lat < s) s = lat;
          if (lat > n) n = lat;
        }
        return [type, name, coords, w, s, e, n];
      });
      setRoads(indexed);
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !candidate || typeof candidate.latitude !== 'number' || typeof candidate.longitude !== 'number') return;

    const draw = () => {
      const { width, height } = canvas.getBoundingClientRect();
      if (!width || !height) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const lat = candidate.latitude!;
      const lon = candidate.longitude!;
      const radius = candidate.radius ?? 250;
      const confidence = candidate.confidence;
      const zoom = ZOOMS[zoomIdx] ?? 1;
      const cx = width / 2;
      const cy = height / 2;
      const ppm = (Math.min(width, height) * 0.32 * zoom) / radius;
      const latScale = 111_320 * ppm;
      const lonScale = latScale * Math.max(0.01, Math.cos((lat * Math.PI) / 180));
      const px = (xLon: number) => cx + (xLon - lon) * lonScale;
      const py = (xLat: number) => cy - (xLat - lat) * latScale;

      ctx.fillStyle = '#0a0b0e';
      ctx.fillRect(0, 0, width, height);

      const step = Math.max(36, Math.min(width, height) / 8);
      ctx.strokeStyle = 'rgba(255,255,255,0.04)';
      ctx.lineWidth = 1;
      for (let gx = cx % step; gx < width; gx += step) {
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, height); ctx.stroke();
      }
      for (let gy = cy % step; gy < height; gy += step) {
        ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(width, gy); ctx.stroke();
      }

      if (roads) {
        const w = lon - cx / lonScale;
        const e = lon + cx / lonScale;
        const s = lat - cy / latScale;
        const n = lat + cy / latScale;
        for (const [type, , coords, rw, rs, re, rn] of roads) {
          if (re < w || rw > e || rn < s || rs > n || coords.length < 2) continue;
          ctx.beginPath();
          ctx.moveTo(px(coords[0][0]), py(coords[0][1]));
          for (let i = 1; i < coords.length; i++) ctx.lineTo(px(coords[i][0]), py(coords[i][1]));
          if (MAJOR.test(type)) { ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 2; }
          else if (PATH.test(type)) { ctx.strokeStyle = 'rgba(255,255,255,0.07)'; ctx.lineWidth = 0.8; }
          else { ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 1.2; }
          ctx.stroke();
        }
      }

      const ringR = Math.max(18, Math.min(Math.min(width, height) * 0.44, radius * ppm));
      const color = confidence === 'high' ? '#22c55e' : confidence === 'medium' ? '#6366f1' : '#f5a524';
      ctx.fillStyle = confidence === 'high' ? 'rgba(34,197,94,0.12)' : 'rgba(99,102,241,0.12)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      for (const m of matches) {
        if (m === candidate || typeof m.latitude !== 'number' || typeof m.longitude !== 'number') continue;
        const mx = px(m.longitude), my = py(m.latitude);
        if (mx < 0 || mx > width || my < 0 || my > height) continue;
        ctx.fillStyle = '#94a3b8';
        ctx.beginPath(); ctx.arc(mx, my, 4, 0, Math.PI * 2); ctx.fill();
      }

      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(cx, cy, 6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [candidate, matches, zoomIdx, roads]);

  return (
    <div className="relative h-full w-full bg-[#0a0b0e]">
      <canvas ref={canvasRef} className="h-full w-full" />
      <div className="pointer-events-none absolute bottom-3 left-3 rounded-md border border-white/10 bg-[#0d0e12]/85 px-2.5 py-1 font-mono text-[10px] text-muted">
        Offline local road canvas · Lublin index only
      </div>
      <div className="absolute bottom-3 right-3 flex flex-col overflow-hidden rounded-lg border border-white/10 bg-[#141418]/95 shadow-xl">
        <button type="button" onClick={() => setZoomIdx((z) => Math.min(ZOOMS.length - 1, z + 1))} aria-label="Zoom in"
          className="flex h-8 w-8 cursor-pointer items-center justify-center border-b border-white/10 text-muted hover:bg-white/10 hover:text-fg">
          <Plus size={15} />
        </button>
        <button type="button" onClick={() => setZoomIdx((z) => Math.max(0, z - 1))} aria-label="Zoom out"
          className="flex h-8 w-8 cursor-pointer items-center justify-center border-b border-white/10 text-muted hover:bg-white/10 hover:text-fg">
          <Minus size={15} />
        </button>
        <button type="button" onClick={() => setZoomIdx(1)} aria-label="Reset zoom"
          className="flex h-8 w-8 cursor-pointer items-center justify-center text-muted hover:bg-white/10 hover:text-fg">
          <RotateCcw size={14} />
        </button>
      </div>
    </div>
  );
}
