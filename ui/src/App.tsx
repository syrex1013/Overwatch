import { Suspense } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AppShell } from '@/components/layout/AppShell';
import { LoadingState } from '@/components/ui/spinner';
import { useView } from '@/lib/router';
import { useStore } from '@/lib/store';
import { viewVariants } from '@/lib/motion';
import { LocatePage } from '@/features/locate/LocatePage';
import { CoveragePage } from '@/features/coverage/CoveragePage';
import { GlobeTab, TraceTab } from '@/features/locate/Adapters';

export function App() {
  const [view, navigate] = useView();
  return (
    <AppShell view={view} onNavigate={navigate}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={view}
          className="flex h-full min-h-0 flex-col"
          variants={viewVariants}
          initial="initial"
          animate="animate"
          exit="exit"
        >
          {view === 'locate' && <LocatePage />}
          {view === 'globe' && (
            <Suspense fallback={<LoadingState label="Loading globe…" description="Preparing the 3D candidate view." />}>
              <GlobeTab />
            </Suspense>
          )}
          {view === 'trace' && (
            <Suspense fallback={<LoadingState label="Loading trace…" description="Preparing the analysis trace." />}>
              <TraceTabWrap />
            </Suspense>
          )}
          {view === 'coverage' && <CoveragePage />}
        </motion.div>
      </AnimatePresence>
    </AppShell>
  );
}

function TraceTabWrap() {
  const report = useStore((s) => s.report);
  return <TraceTab report={report} />;
}
