import { motion } from 'framer-motion';
import { Suspense, lazy } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Database, MapPin, RefreshCw, Route } from 'lucide-react';
import { Skeleton, Spinner } from '@/components/ui/spinner';
import { listItemVariants } from '@/lib/motion';
import { fetchCoverage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { LoadingState } from '@/components/ui/spinner';

// Lazy like Map3D/Globe: keeps MapLibre out of the main bundle until visited.
const CoverageMap = lazy(() => import('./CoverageMap').then((m) => ({ default: m.CoverageMap })));

export function CoveragePage() {
  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['coverage'],
    queryFn: fetchCoverage,
  });

  if (isLoading) {
    return (
      <div className="mx-auto max-w-6xl space-y-6 p-6" role="status" aria-label="Loading coverage">
        <div className="space-y-2">
          <Skeleton className="h-3 w-40" />
          <Skeleton className="h-6 w-64" />
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="space-y-2 rounded-lg border border-border bg-surface p-4">
              <Skeleton className="h-3 w-1/2" />
              <Skeleton className="h-6 w-1/3" />
              <Skeleton className="h-3 w-2/3" />
            </div>
          ))}
        </div>
        <Skeleton className="h-64 w-full rounded-lg" />
        <p className="flex items-center gap-2 text-xs text-muted">
          <Spinner size={13} className="text-accent" /> Loading local coverage index…
        </p>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div className="mx-auto max-w-lg p-8 text-center">
        <div className="rounded-xl border border-danger/40 bg-danger/10 p-6">
          <AlertCircle className="mx-auto mb-2 text-danger" size={20} />
          <p className="text-sm font-medium text-fg">Coverage could not be loaded</p>
          <p className="mt-1 text-xs text-muted">{(error as Error)?.message ?? 'Unknown error'}</p>
          <button type="button" disabled={isFetching} onClick={() => void refetch()} aria-busy={isFetching || undefined}
            className="mt-4 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-white px-3 text-xs font-semibold text-zinc-950 disabled:opacity-60">
            {isFetching ? <Spinner size={12} /> : <RefreshCw size={12} />} {isFetching ? 'Retrying…' : 'Retry'}
          </button>
        </div>
      </div>
    );
  }

  const s = data.summary;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Local Reference Index</p>
          <h2 className="text-lg font-semibold text-fg">Data Coverage & Galleries</h2>
        </div>
        <button type="button" disabled={isFetching} onClick={() => void refetch()} aria-busy={isFetching || undefined}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-white/12 bg-white/5 px-3 text-xs font-medium text-fg hover:bg-white/10 disabled:opacity-60">
          {isFetching ? <Spinner size={12} /> : <RefreshCw size={12} />} {isFetching ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard index={0} icon={Database} label="Indexed photos" value={(s.indexedPhotos ?? 0).toLocaleString()} sub={`${(s.stagedPhotos ?? 0).toLocaleString()} staged`} />
        <StatCard index={1} icon={MapPin} label="Landmark sites" value={String(s.landmarkSites ?? data.landmarks.length)} sub={`${s.landmarkReferencePhotos ?? 0} reference photos`} />
        <StatCard index={2} icon={Route} label="Road coverage" value={data.roads ? `${data.roads.coveredPct}%` : 'n/a'} sub={`${s.roadTotalKm ?? 0} km total`} />
        <StatCard index={3} icon={Database} label="Catalog records" value={(s.catalogRecords ?? 0).toLocaleString()} sub={`${data.galleries.length} galleries`} />
      </div>

      {/* Coverage Heatmap + Landmarks */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-2">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Spatial Density Grid</p>
          <Suspense fallback={<LoadingState label="Loading coverage map…" description="Loading basemap, roads and 3D buildings." className="h-[340px] rounded-lg border border-border" />}>
            <CoverageMap map={data.map} landmarks={data.landmarks} />
          </Suspense>
        </div>

        <div className="space-y-2">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Landmarks ({data.landmarks.length})</p>
          <div className="space-y-2">
            {data.landmarks.map((lm) => (
              <div key={lm.name} className="rounded-xl border border-white/10 bg-surface p-3">
                <p className="text-xs font-semibold text-fg">{lm.name}</p>
                <p className="mt-0.5 font-mono text-[11px] text-muted">
                  {lm.references ?? 0} refs · {lm.queries ?? 0} queries
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Galleries Table */}
      <div className="space-y-2">
        <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">City Galleries</p>
        <div className="overflow-x-auto rounded-xl border border-white/10 bg-surface">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 font-mono text-[10px] uppercase tracking-wider text-muted">
              <tr>
                <th className="px-4 py-2.5">Gallery</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Indexed</th>
                <th className="px-4 py-2.5">Radius</th>
                <th className="px-4 py-2.5">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {data.galleries.map((g) => (
                <tr key={g.slug} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-2.5 font-medium text-fg">{g.label ?? g.city ?? g.slug}</td>
                  <td className="px-4 py-2.5">
                    <span className={cn('rounded px-1.5 py-0.5 font-mono text-[10px] uppercase',
                      g.status === 'ready' || g.status === 'active' ? 'bg-ok/15 text-ok' : 'bg-warn/15 text-warn')}>
                      {g.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-muted">{(g.indexed ?? 0).toLocaleString()}</td>
                  <td className="px-4 py-2.5 font-mono text-muted">{g.radiusM ? `${(g.radiusM / 1000).toFixed(1)} km` : '—'}</td>
                  <td className="px-4 py-2.5 font-mono text-muted">{g.updatedAt ? new Date(g.updatedAt).toLocaleDateString() : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function StatCard({ icon: Icon, label, value, sub, index = 0 }: { icon: typeof Database; label: string; value: string; sub: string; index?: number }) {
  return (
    <motion.div custom={index} variants={listItemVariants} initial="initial" animate="animate" className="rounded-lg border border-border bg-surface p-4">
      <div className="flex items-center justify-between text-muted">
        <span className="font-mono text-[10px] uppercase tracking-wider">{label}</span>
        <Icon size={14} />
      </div>
      <p className="mt-2 text-xl font-semibold text-fg">{value}</p>
      <p className="mt-0.5 text-[11px] text-muted">{sub}</p>
    </motion.div>
  );
}
