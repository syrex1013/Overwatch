import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { formatElapsed, PIPELINE_STAGES, stageLabel, type AnalysisProgress } from '@/lib/progress';
import { cn } from '@/lib/utils';
import { Progress } from './progress';
import { Spinner } from './spinner';

function useElapsed(startedAt: number | null, active: boolean): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active || startedAt == null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [active, startedAt]);
  if (startedAt == null) return null;
  return formatElapsed(now - startedAt);
}

/** Spinner + stage label + bar, for the app chrome and the lookup modal. */
export function AnalysisProgressBar({
  progress,
  active,
  compact = false,
  className,
}: {
  progress: AnalysisProgress;
  active: boolean;
  compact?: boolean;
  className?: string;
}) {
  const elapsed = useElapsed(progress.startedAt, active);
  const pct = progress.value != null ? `${progress.value}%` : null;
  return (
    <div role="status" aria-live="polite" className={cn('space-y-1.5', className)}>
      <div className="flex items-center gap-2 text-xs">
        {active ? <Spinner size={13} className="text-accent" /> : <Check size={13} className="shrink-0 text-ok" aria-hidden="true" />}
        <span className="min-w-0 flex-1 truncate font-medium text-fg">{progress.label || 'Working…'}</span>
        {elapsed && <span className="shrink-0 font-mono text-[11px] text-muted">{elapsed}</span>}
        {pct && <span className="shrink-0 font-mono text-[11px] text-muted">{pct}</span>}
      </div>
      <Progress
        value={progress.value}
        indeterminate={progress.indeterminate}
        aria-label={progress.label || 'Analysis progress'}
      />
      {!compact && progress.completed.length > 0 && (
        <ul className="space-y-1 pt-1 text-[11px] text-muted" aria-label="Completed analysis stages">
          {PIPELINE_STAGES.filter((s) => progress.completed.includes(s.id)).map((s) => (
            <li key={s.id} className="flex items-center gap-1.5">
              <Check size={11} className="shrink-0 text-ok" aria-hidden="true" />
              <span>{s.label}</span>
            </li>
          ))}
          {progress.activeStage && !progress.completed.includes(progress.activeStage) && (
            <li className="flex items-center gap-1.5 text-fg">
              <Spinner size={11} className="text-accent" label={stageLabel(progress.activeStage)} />
              <span>{stageLabel(progress.activeStage)}…</span>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
