import { useCallback, useMemo, useRef, useState } from 'react';
import { Crosshair, Minus, Pause, Play, Plus, RotateCcw, GlobeIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { GlobeViewProps } from './types';
import { createView, reset, zoom } from './controller';
import { formatLatLon, hasWebGL, latLonToVector } from './math';
import { GlobeCanvas } from './Scene';

function HudButton({ label, onClick, active, children }: { label: string; onClick: () => void; active?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={cn('flex size-8 items-center justify-center rounded-md border border-white/10 bg-black/50 text-slate-300 backdrop-blur transition hover:border-cyan-400/50 hover:text-cyan-300',
        active && 'border-cyan-400/60 text-cyan-300')}>
      {children}
    </button>
  );
}

export function GlobeView({ candidates, selectedIndex, onSelect }: GlobeViewProps) {
  const valid = useMemo(() => candidates.filter((c) => Number.isFinite(c.latitude) && Number.isFinite(c.longitude)), [candidates]);
  const view = useRef(createView()).current;
  const webgl = useMemo(() => (typeof document === 'undefined' ? true : hasWebGL()), []);
  const [readout, setReadout] = useState({ lat: view.lat, lon: view.lon, dist: view.dist });
  const [auto, setAuto] = useState(true);
  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const onView = useCallback((lat: number, lon: number, dist: number) => {
    setReadout({ lat, lon, dist });
    setAuto((a) => (a === view.auto ? a : view.auto));
  }, [view]);
  const onHover = useCallback((i: number | null, x: number, y: number) => {
    const r = box.current?.getBoundingClientRect();
    setHover(i == null ? null : { i, x: x - (r?.left ?? 0), y: y - (r?.top ?? 0) });
  }, []);

  if (!webgl) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#07090c] p-6 text-center text-slate-400" role="alert">
        <GlobeIcon className="size-8 text-amber-400" />
        <p className="text-sm font-medium text-slate-200">3D globe unavailable</p>
        <p className="max-w-xs text-xs">WebGL is not supported or is disabled in this browser. Candidate list and analysis trace remain available.</p>
      </div>
    );
  }
  const hovered = hover ? valid[hover.i] : null;
  void latLonToVector;
  return (
    <div ref={box} className="relative h-full w-full overflow-hidden bg-[#07090c] select-none">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(34,211,238,0.06),transparent_65%)]" />
      <GlobeCanvas candidates={valid} selectedIndex={selectedIndex} onSelect={onSelect} view={view} onView={onView} onHover={onHover} />

      {hovered && hover && (
        <div className="pointer-events-none absolute z-20 max-w-60 -translate-x-1/2 -translate-y-full rounded-md border border-cyan-400/30 bg-black/80 px-2 py-1 text-xs text-slate-200 backdrop-blur"
          style={{ left: hover.x, top: hover.y - 14 }}>
          <div className="font-medium text-cyan-300">#{hover.i + 1} {hovered.place ?? 'Unnamed location'}</div>
          <div className="font-mono text-[10px] text-slate-400">{formatLatLon(hovered.latitude, hovered.longitude)} · {hovered.confidence}</div>
        </div>
      )}

      <div className="pointer-events-none absolute left-3 top-3 rounded-md border border-white/10 bg-black/50 px-2.5 py-1.5 font-mono text-[11px] text-slate-300 backdrop-blur">
        <div className="flex items-center gap-1.5 text-cyan-300"><Crosshair className="size-3" /> VIEW CENTER</div>
        <div>{formatLatLon(readout.lat, readout.lon)}</div>
        <div className="text-slate-500">ALT {(readout.dist - 1).toFixed(2)} R⊕</div>
      </div>

      <div className="absolute right-3 top-3 flex flex-col gap-1.5">
        <HudButton label="Zoom in" onClick={() => zoom(view, 0.8)}><Plus className="size-4" /></HudButton>
        <HudButton label="Zoom out" onClick={() => zoom(view, 1.25)}><Minus className="size-4" /></HudButton>
        <HudButton label="Reset view" onClick={() => { reset(view); setAuto(true); }}><RotateCcw className="size-4" /></HudButton>
        <HudButton label={auto ? 'Pause auto-rotate' : 'Resume auto-rotate'} active={auto}
          onClick={() => { view.auto = !view.auto; setAuto(view.auto); }}>
          {auto ? <Pause className="size-4" /> : <Play className="size-4" />}
        </HudButton>
      </div>

      <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-3 rounded-md border border-white/10 bg-black/50 px-2.5 py-1.5 text-[10px] text-slate-400 backdrop-blur">
        <span className="flex items-center gap-1"><i className="size-2 rounded-full bg-cyan-400" />High</span>
        <span className="flex items-center gap-1"><i className="size-2 rounded-full bg-cyan-200" />Medium</span>
        <span className="flex items-center gap-1"><i className="size-2 rounded-full bg-amber-500" />Low</span>
        <span className="flex items-center gap-1"><i className="h-px w-3 border-t border-dashed border-amber-500" />Alt. route</span>
        <span>Ring = uncertainty radius</span>
      </div>

      {valid.length === 0 && (
        <div className="pointer-events-none absolute bottom-3 right-3 rounded-md border border-white/10 bg-black/50 px-2.5 py-1.5 text-[11px] text-slate-400 backdrop-blur">
          No candidates yet — awaiting analysis
        </div>
      )}
    </div>
  );
}
