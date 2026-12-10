import { Component, lazy, Suspense, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchCities } from '@/lib/api';
import { resolveCandidate } from '@/lib/geo';
import { useStore, visibleMatches } from '@/lib/store';
import { LoadingState } from '@/components/ui/spinner';
import type { Candidate, Report } from '@/lib/types';

interface GlobeProps { candidates: Candidate[]; selectedIndex: number; onSelect(i: number): void }
interface TraceProps { report: Report | null }
export interface Map3DProps {
  candidates: Candidate[]; selectedIndex: number; onSelect(i: number): void;
  className?: string; mode?: 'locate' | 'globe'; flat?: boolean; onLoadError?(error?: unknown): void;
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
  // Only the MapLibre globe is a user-facing map now: same roads and 3D
  // buildings basemap as Locate. The textured globe remains solely as an
  // offline fallback when vector tiles cannot load.
  const [tilesFailed, setTilesFailed] = useState(false);

  return (
    <div className="relative h-full min-h-[480px] w-full bg-[#09090b]">
      {!tilesFailed ? (
        <Boundary fallback={<Globe candidates={candidates} selectedIndex={selectedIndex} onSelect={select} />}>
          <Suspense fallback={<LoadingState label="Loading OSM 3D globe…" description="Building the terrain view." />}>
            <Map3D candidates={candidates} selectedIndex={selectedIndex} onSelect={select} mode="globe" onLoadError={() => setTilesFailed(true)} />
          </Suspense>
        </Boundary>
      ) : (
        <Boundary fallback={<LoadingState label="Globe unavailable" description="The 3D globe could not start on this device." indeterminate={false} />}>
          <Globe candidates={candidates} selectedIndex={selectedIndex} onSelect={select} />
        </Boundary>
      )}
    </div>
  );
}

export function TraceTab({ report }: { report: Report | null }) {
  return (
    <Boundary fallback={<LoadingState label="Trace unavailable" description="The analysis trace could not start." indeterminate={false} />}>
      <Trace report={report} />
    </Boundary>
  );
}
