import { AnimatePresence, motion } from 'framer-motion';
import { Crosshair, Globe2, Layers, Network, ShieldAlert } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { AnalysisProgressBar } from '@/components/ui/analysis-progress';
import { Spinner } from '@/components/ui/spinner';
import { popVariants } from '@/lib/motion';
import { useStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import { VIEWS, type View } from '@/lib/router';

const META: Record<View, { label: string; title: string; icon: typeof Crosshair }> = {
  locate: { label: 'Locate an image', title: 'Image geolocation', icon: Crosshair },
  globe: { label: 'Globe', title: 'Candidate globe', icon: Globe2 },
  trace: { label: 'Trace', title: 'Analysis trace', icon: Network },
  coverage: { label: 'Data coverage', title: 'Data coverage', icon: Layers },
};

export function ClassificationBanner() {
  return (
    <div role="note" className="flex h-6 shrink-0 items-center justify-between bg-warn px-4 font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-bg">
      <span>CONFIDENTIAL</span>
      <span className="hidden sm:inline">LOCAL WORKSPACE · NOT FOR DISTRIBUTION</span>
      <span>VISUAL INTELLIGENCE</span>
    </div>
  );
}

function RailButton({ v, view, onNavigate }: { v: View; view: View; onNavigate(v: View): void }) {
  const { icon: Icon, label } = META[v];
  const active = v === view;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-current={active ? 'page' : undefined}
          onClick={() => onNavigate(v)}
          className={cn(
            'relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-md text-muted transition-colors hover:text-fg focus-visible:outline-2 focus-visible:outline-accent',
            active && 'text-accent',
          )}
        >
          {active && (
            <motion.span
              layoutId="rail-active"
              className="absolute inset-0 rounded-md border border-border bg-surface-2"
              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
              aria-hidden="true"
            />
          )}
          <Icon size={18} className="relative" aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function Rail({ view, onNavigate }: { view: View; onNavigate(v: View): void }) {
  return (
    <TooltipProvider delayDuration={100}>
      <nav aria-label="Workspace views" className="hidden w-14 shrink-0 flex-col items-center gap-2 border-r border-border bg-surface py-3 sm:flex">
        <button type="button" onClick={() => onNavigate('locate')} aria-label="ImageOSINT, locate view"
          className="mb-3 flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-accent/40 bg-accent/10 text-accent focus-visible:outline-2 focus-visible:outline-accent">
          <Crosshair size={18} aria-hidden="true" />
        </button>
        {VIEWS.map((v) => <RailButton key={v} v={v} view={view} onNavigate={onNavigate} />)}
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="mt-auto flex h-9 w-9 items-center justify-center"><span className="h-2 w-2 rounded-full bg-ok" /></span>
          </TooltipTrigger>
          <TooltipContent side="right">Local workspace</TooltipContent>
        </Tooltip>
      </nav>
    </TooltipProvider>
  );
}

/** Bottom tab bar for small screens, where the icon rail would crowd the map. */
function MobileNav({ view, onNavigate }: { view: View; onNavigate(v: View): void }) {
  return (
    <nav aria-label="Workspace views" className="flex shrink-0 items-stretch justify-around border-t border-border bg-surface sm:hidden">
      {VIEWS.map((v) => {
        const { icon: Icon, label } = META[v];
        const active = v === view;
        return (
          <button
            key={v}
            type="button"
            aria-label={label}
            aria-current={active ? 'page' : undefined}
            onClick={() => onNavigate(v)}
            className={cn(
              'flex flex-1 cursor-pointer flex-col items-center gap-0.5 py-2 text-[10px] font-medium text-muted transition-colors',
              active && 'text-accent',
            )}
          >
            <Icon size={18} aria-hidden="true" />
            <span>{label.split(' ')[0]}</span>
          </button>
        );
      })}
    </nav>
  );
}

function GlobalProgress() {
  const running = useStore((s) => s.running);
  const loadingSample = useStore((s) => s.loadingSample);
  const progress = useStore((s) => s.progress);
  const cancel = useStore((s) => s.cancel);
  const active = running || loadingSample;
  return (
    <AnimatePresence initial={false}>
      {active && (
        <motion.div
          key="global-progress"
          variants={popVariants}
          initial="initial"
          animate="animate"
          exit="exit"
          className="shrink-0 border-b border-border bg-surface px-4 py-2 sm:px-5"
        >
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <AnalysisProgressBar progress={progress} active compact />
            </div>
            {running && (
              <button
                type="button"
                onClick={cancel}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-surface-2 px-2.5 text-[11px] font-medium text-fg transition-colors hover:border-danger/60 hover:text-danger focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Spinner size={11} label="Cancelling is available while analysis runs" /> Cancel
              </button>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function TopBar({ view, onNavigate }: { view: View; onNavigate(v: View): void }) {
  return (
    <header className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border bg-surface px-4 py-2 sm:px-5">
      <div className="min-w-0">
        <p className="hidden truncate font-mono text-[10px] uppercase tracking-[0.18em] text-muted sm:block">
          ImageOSINT <b className="text-border">/</b> Case LOCAL-001 <b className="text-border">/</b> <span className="text-accent">{META[view].label.split(' ')[0]}</span>
        </p>
        <h1 className="truncate text-base font-semibold">{META[view].title}</h1>
      </div>
      <div className="flex min-w-0 items-center gap-3">
        <Tabs value={view} onValueChange={(v) => onNavigate(v as View)} className="hidden md:block">
          <TabsList aria-label="Workspace views">
            {VIEWS.map((v) => <TabsTrigger key={v} value={v}>{META[v].label}</TabsTrigger>)}
          </TabsList>
        </Tabs>
        <Badge tone="warn" className="hidden items-center gap-1 lg:inline-flex"><ShieldAlert size={11} aria-hidden="true" /> Restricted</Badge>
        <Badge tone="ok" className="hidden xl:inline-flex">Local workspace</Badge>
      </div>
    </header>
  );
}

export function AppShell({ view, onNavigate, children }: { view: View; onNavigate(v: View): void; children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <ClassificationBanner />
      <div className="flex min-h-0 flex-1">
        <Rail view={view} onNavigate={onNavigate} />
        <div className="flex min-w-0 flex-1 flex-col">
          <TopBar view={view} onNavigate={onNavigate} />
          <GlobalProgress />
          <main className="min-h-0 flex-1 overflow-auto" id="main">{children}</main>
          <footer className="hidden h-7 shrink-0 items-center justify-between border-t border-border bg-surface px-5 font-mono text-[10px] text-muted sm:flex">
            <span>ImageOSINT</span>
            <span className="truncate">Local processing where supported · Confidence labels are model judgments, not calibrated probabilities</span>
          </footer>
          <MobileNav view={view} onNavigate={onNavigate} />
        </div>
      </div>
    </div>
  );
}
