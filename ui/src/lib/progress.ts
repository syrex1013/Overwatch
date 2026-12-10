import type { Stage } from './types';

/** Analysis pipeline, in the order lib/analysis.mjs runs it. */
export const PIPELINE_STAGES: { id: string; label: string }[] = [
  { id: 'exif', label: 'Reading photo metadata' },
  { id: 'text', label: 'Reading signs and text' },
  { id: 'stamp', label: 'Checking date stamps' },
  { id: 'forensics', label: 'Running forensic signals' },
  { id: 'lublin', label: 'Matching Lublin references' },
  { id: 'gallery', label: 'Searching reference galleries' },
  { id: 'vision', label: 'Reading the scene' },
  { id: 'models', label: 'Cross-checking models' },
  { id: 'arbitrate', label: 'Ranking candidates' },
  { id: 'references', label: 'Finding street references' },
  { id: 'verify', label: 'Verifying geometry' },
  { id: 'geocode', label: 'Resolving place names' },
];

const LABELS = new Map(PIPELINE_STAGES.map((s) => [s.id, s.label]));

export const stageLabel = (id: string) => LABELS.get(id) ?? id.replace(/_/g, ' ');

export interface AnalysisProgress {
  /** 0–100, or null while the total work is unknown. */
  value: number | null;
  indeterminate: boolean;
  label: string;
  /** Pipeline stage ids already reported complete, in pipeline order. */
  completed: string[];
  activeStage: string | null;
  startedAt: number | null;
}

export const IDLE_PROGRESS: AnalysisProgress = {
  value: null,
  indeterminate: false,
  label: '',
  completed: [],
  activeStage: null,
  startedAt: null,
};

export function startProgress(now = Date.now()): AnalysisProgress {
  return {
    value: null,
    indeterminate: true,
    label: 'Preparing image…',
    completed: [],
    activeStage: null,
    startedAt: now,
  };
}

const DONE_STATUSES = new Set(['done', 'complete', 'completed', 'ok']);

/**
 * Map streamed NDJSON reports onto a progress value.
 * Determinate once at least one stage has reported; clamped below 100
 * until the server sends a final report, so the bar never claims done early.
 */
export function progressFromReport(
  stages: Stage[] | undefined,
  status: string | undefined,
  startedAt: number | null,
): AnalysisProgress {
  const reported = (stages ?? []).map((s) => s.stage);
  const completed = PIPELINE_STAGES.map((s) => s.id).filter((id) => reported.includes(id));
  const last = stages?.[stages.length - 1];
  // The server streams an optional 'searching' preliminary, then one final
  // report with no status field. Anything else is treated as in progress.
  const done = status !== 'searching' && (status === undefined || DONE_STATUSES.has(status));

  if (done) {
    return {
      value: 100,
      indeterminate: false,
      label: 'Analysis complete',
      completed: PIPELINE_STAGES.map((s) => s.id).filter((id) => reported.includes(id)),
      activeStage: null,
      startedAt,
    };
  }

  if (completed.length === 0) {
    return {
      value: null,
      indeterminate: true,
      label: status === 'searching' ? 'Top matches found. Confirming the scene…' : 'Analyzing the image…',
      completed,
      activeStage: last?.stage ?? null,
      startedAt,
    };
  }

  const raw = Math.round((completed.length / PIPELINE_STAGES.length) * 100);
  const value = Math.min(92, Math.max(4, raw));
  return {
    value,
    indeterminate: false,
    label: `${stageLabel(last?.stage ?? completed[completed.length - 1])}…`,
    completed,
    activeStage: last?.stage ?? null,
    startedAt,
  };
}

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
}
