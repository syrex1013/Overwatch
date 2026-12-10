import { Component, lazy, Suspense, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchCities } from '@/lib/api';
import { resolveCandidate } from '@/lib/geo';
import { useStore, visibleMatches } from '@/lib/store';
import type { Candidate, Report } from '@/lib/types';

interface GlobeProps { candidates: Candidate[]; selectedIndex: number; onSelect(i: number): void }
interface TraceProps { report: Report | null }
export interface Map3DProps {
  candidates: Candidate[]; selectedIndex: number; onSelect(i: number): void;
  className?: string; mode?: 'locate' | 'globe'; onLoadError?(error?: unknown): void;
}

const Globe = lazy(() => import('@/features/globe').then((m) => ({ default: m.GlobeView as unknown as ComponentType<GlobeProps> })));
const Trace = lazy(() => import('@/features/trace').then((m) => ({ default: m.TraceView as unknown as ComponentType<TraceProps> })));
export const Map3D = lazy(() => import('@/features/map3d').then((m) => ({ default: m.Map3D as unknown as ComponentType<Map3DProps> })));

export const useCities = () => useQuery({ queryKey: ['cities'], queryFn: fetchCities, staleTime: Infinity });

/** Top matches with atlas-resolved coordinates. */
export function useResolvedMatches(): Candidate[] {
  const report = useStore((s) => s.report);
  const { data: cities } = useCities();
  return useMemo(() => visibleMatches(report).map((c) => resolveCandidate(c, cities ?? [])), [report, cities]);
}

export class Boundary extends Component<{ fallback: ReactNode; onError?(e: unknown): void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) { this.props.onError?.(error); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export function GlobeTab() {
  const candidates = useResolvedMatches();
  const selectedIndex = useStore((s) => s.selectedIndex);
  const select = useStore((s) => s.select);
  const [layer, setLayer] = useState<'osm' | 'night'>('osm');

  return (
    <div className="relative h-full min-h-[480px] w-full bg-[#09090b]">
      <div className="absolute left-3 top-3 z-20 flex overflow-hidden rounded-lg border border-white/10 bg-[#141418]/95 shadow-lg backdrop-blur-md">
        <button type="button" onClick={() => setLayer('osm')}
          className={`cursor-pointer px-3 py-1.5 text-xs font-medium transition-colors ${layer === 'osm' ? 'bg-white text-zinc-950' : 'text-muted hover:text-fg'}`}>
          OSM 3D Globe
        </button>
        <button type="button" onClick={() => setLayer('night')}
          className={`cursor-pointer px-3 py-1.5 text-xs font-medium transition-colors ${layer === 'night' ? 'bg-white text-zinc-950' : 'text-muted hover:text-fg'}`}>
          Night Lights
        </button>
      </div>

      {layer === 'osm' ? (
        <Boundary fallback={<Globe candidates={candidates} selectedIndex={selectedIndex} onSelect={select} />}>
          <Suspense fallback={<p className="p-6 font-mono text-xs text-muted">Loading OSM 3D globe…</p>}>
            <Map3D candidates={candidates} selectedIndex={selectedIndex} onSelect={select} mode="globe" onLoadError={() => setLayer('night')} />
          </Suspense>
        </Boundary>
      ) : (
        <Boundary fallback={<p className="p-6 text-sm text-muted">Globe unavailable.</p>}>
          <Globe candidates={candidates} selectedIndex={selectedIndex} onSelect={select} />
        </Boundary>
      )}
    </div>
  );
}

export function TraceTab({ report }: { report: Report | null }) {
  return (
    <Boundary fallback={<p className="p-6 text-sm text-muted">Trace unavailable.</p>}>
      <Trace report={report} />
    </Boundary>
  );
}
