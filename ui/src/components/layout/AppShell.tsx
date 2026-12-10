import { Crosshair, Globe2, Layers, Network, ShieldAlert } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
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

function Rail({ view, onNavigate }: { view: View; onNavigate(v: View): void }) {
  return (
    <TooltipProvider delayDuration={100}>
      <nav aria-label="Workspace views" className="flex w-14 shrink-0 flex-col items-center gap-2 border-r border-border bg-surface py-3">
        <button type="button" onClick={() => onNavigate('locate')} aria-label="ImageOSINT, locate view"
          className="mb-3 flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-accent/40 bg-accent/10 text-accent">
          <Crosshair size={18} />
        </button>
        {VIEWS.map((v) => {
          const { icon: Icon, label } = META[v];
          const active = v === view;
          return (
            <Tooltip key={v}>
              <TooltipTrigger asChild>
                <button type="button" aria-label={label} aria-current={active ? 'page' : undefined} onClick={() => onNavigate(v)}
                  className={cn('flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-transparent text-muted transition-colors hover:text-fg',
                    active && 'border-border bg-surface-2 text-accent')}>
                  <Icon size={18} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right">{label}</TooltipContent>
            </Tooltip>
          );
        })}
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="mt-auto flex h-9 w-9 items-center justify-center"><span className="h-2 w-2 rounded-full bg-ok shadow-[0_0_8px_var(--color-ok)]" /></span>
          </TooltipTrigger>
          <TooltipContent side="right">Local workspace</TooltipContent>
        </Tooltip>
      </nav>
    </TooltipProvider>
  );
}

function TopBar({ view, onNavigate }: { view: View; onNavigate(v: View): void }) {
  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-border bg-surface px-5">
      <div className="min-w-0">
        <p className="truncate font-mono text-[10px] uppercase tracking-[0.18em] text-muted">
          ImageOSINT <b className="text-border">/</b> Case LOCAL-001 <b className="text-border">/</b> <span className="text-accent">{META[view].label.split(' ')[0]}</span>
        </p>
        <h1 className="truncate text-base font-semibold">{META[view].title}</h1>
      </div>
      <div className="flex items-center gap-3">
        <Tabs value={view} onValueChange={(v) => onNavigate(v as View)}>
          <TabsList aria-label="Workspace views">
            {VIEWS.map((v) => <TabsTrigger key={v} value={v}>{META[v].label}</TabsTrigger>)}
          </TabsList>
        </Tabs>
        <Badge tone="warn" className="hidden items-center gap-1 md:inline-flex"><ShieldAlert size={11} /> Restricted</Badge>
        <Badge tone="ok" className="hidden md:inline-flex">Local workspace</Badge>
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
          <main className="min-h-0 flex-1 overflow-auto" id="main">{children}</main>
          <footer className="flex h-7 shrink-0 items-center justify-between border-t border-border bg-surface px-5 font-mono text-[10px] text-muted">
            <span>ImageOSINT</span>
            <span className="truncate">Local processing where supported · Confidence labels are model judgments, not calibrated probabilities</span>
          </footer>
        </div>
      </div>
    </div>
  );
}
