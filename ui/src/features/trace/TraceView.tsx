import { useMemo, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, Info, Network, XCircle } from 'lucide-react';
import type { Report } from '@/lib/types';
import { cn } from '@/lib/utils';
import { buildTrace, type TraceEntry } from './buildTrace';

const ICON: Record<TraceEntry['status'], typeof CheckCircle2> = {
  ok: CheckCircle2,
  warn: AlertTriangle,
  info: Info,
  error: XCircle,
};

const TONE: Record<TraceEntry['status'], string> = {
  ok: 'text-ok border-ok/30 bg-ok/10',
  warn: 'text-warn border-warn/30 bg-warn/10',
  info: 'text-accent border-accent/30 bg-accent/10',
  error: 'text-danger border-danger/30 bg-danger/10',
};

export function TraceView({ report }: { report: Report | null }) {
  const entries = useMemo(() => buildTrace(report), [report]);
  const [copied, setCopied] = useState(false);

  const copyJson = async () => {
    if (!report) return;
    await navigator.clipboard?.writeText(JSON.stringify(report, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  if (!report) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 bg-surface text-muted">
          <Network size={20} />
        </div>
        <p className="text-sm font-medium text-fg">No active analysis trace</p>
        <p className="max-w-sm text-xs text-muted">Run an image lookup or load the Cracow Gate example in Locate to inspect pipeline stages, visual signals, and candidate scoring.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl p-6">
      <div className="mb-6 flex items-center justify-between gap-4 border-b border-border pb-4">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted">Pipeline Audit</p>
          <h2 className="text-lg font-semibold text-fg">Analysis Trace ({entries.length} events)</h2>
        </div>
        <button type="button" onClick={copyJson}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-white px-3 text-xs font-medium text-bg transition-opacity hover:opacity-90">
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? 'Copied JSON' : 'Copy JSON'}
        </button>
      </div>

      <ol className="relative space-y-4 border-l border-border pl-6">
        {entries.map((entry) => {
          const Icon = ICON[entry.status];
          return (
            <li key={entry.id} className="relative rounded-lg border border-white/10 bg-surface p-4">
              <span className={cn('absolute -left-[35px] top-4 flex h-5 w-5 items-center justify-center rounded-full border bg-bg', TONE[entry.status])}>
                <Icon size={12} />
              </span>
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <span className="rounded border border-white/10 bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted">
                  {entry.phase}
                </span>
                <span className="text-sm font-medium text-fg">{entry.title}</span>
              </div>
              <p className="text-xs leading-relaxed text-muted">{entry.detail}</p>
              {entry.meta && entry.meta.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {entry.meta.map((m) => (
                    <span key={m} className="rounded bg-white/5 px-2 py-0.5 font-mono text-[10px] text-fg/80">{m}</span>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
