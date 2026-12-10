import { Suspense } from 'react';
import { AppShell } from '@/components/layout/AppShell';
import { useView } from '@/lib/router';
import { useStore } from '@/lib/store';
import { LocatePage } from '@/features/locate/LocatePage';
import { CoveragePage } from '@/features/coverage/CoveragePage';
import { GlobeTab, TraceTab } from '@/features/locate/Adapters';


export function App() {
  const [view, navigate] = useView();
  return (
    <AppShell view={view} onNavigate={navigate}>
      {view === 'locate' && <LocatePage />}
      {view === 'globe' && <Suspense fallback={<Loading />}><GlobeTab /></Suspense>}
      {view === 'trace' && <Suspense fallback={<Loading />}><TraceTabWrap /></Suspense>}
      {view === 'coverage' && <CoveragePage />}
    </AppShell>
  );
}

function TraceTabWrap() {
  const report = useStore((s) => s.report);
  return <TraceTab report={report} />;
}

export const Loading = () => <p className="p-6 font-mono text-xs text-muted">Loading view…</p>;
