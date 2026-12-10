import { useEffect, useRef } from 'react';
import type { CoverageMapData, Landmark } from '@/lib/types';

export function CoverageMap({ map, landmarks }: { map: CoverageMapData | null | undefined; landmarks: Landmark[] }) {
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
        const t = Math.min(1, Math.log1p(cell.count) / Math.log1p(maxCount));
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

  return <canvas ref={canvasRef} className="h-[300px] w-full rounded-xl border border-white/10 bg-[#09090b]" />;
}
