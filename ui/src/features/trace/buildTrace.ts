import type { Report } from '@/lib/types';

export interface TraceEntry {
  id: string;
  phase: string;
  title: string;
  status: 'ok' | 'warn' | 'info' | 'error';
  detail: string;
  meta?: string[];
}

export function buildTrace(report: Report | null): TraceEntry[] {
  if (!report) return [];
  const entries: TraceEntry[] = [];

  if (report.model || report.status) {
    entries.push({
      id: 'init',
      phase: 'PIPELINE',
      title: report.model ? `Model · ${report.model}` : 'Visual intelligence pipeline',
      status: report.status === 'error' ? 'error' : 'ok',
      detail: `Status: ${report.status ?? report.pilot?.status ?? 'complete'}`,
    });
  }

  (report.stages ?? []).forEach((s, i) => {
    const err = s.error || s.status === 'failed' || s.status === 'error';
    const warn = s.status === 'skipped' || s.status === 'partial';
    entries.push({
      id: `stage-${i}`,
      phase: 'STAGE',
      title: s.stage,
      status: err ? 'error' : warn ? 'warn' : 'ok',
      detail: s.error ? s.error : `Stage status: ${s.status}`,
    });
  });

  if (report.regionCandidates?.length) {
    entries.push({
      id: 'regions',
      phase: 'GEOESTIMATION',
      title: `${report.regionCandidates.length} regional candidate${report.regionCandidates.length > 1 ? 's' : ''} narrowed`,
      status: 'info',
      detail: report.regionCandidates
        .slice(0, 4)
        .map((r) => [r.place || r.city, r.country, r.radiusMeters ? `${(r.radiusMeters / 1000).toFixed(1)} km` : ''].filter(Boolean).join(' · '))
        .join(' | '),
    });
  }

  if (report.clues?.length) {
    entries.push({
      id: 'clues',
      phase: 'SIGNALS',
      title: `${report.clues.length} visual clue${report.clues.length > 1 ? 's' : ''} extracted`,
      status: 'ok',
      detail: report.clues.join(' • '),
    });
  }

  if (report.forensics?.signals?.length) {
    const measured = report.forensics.summary?.measured_count ?? report.forensics.signals.length;
    entries.push({
      id: 'forensics',
      phase: 'AUTHENTICITY',
      title: `Forensic signal check (${measured} measured)`,
      status: 'info',
      detail: report.forensics.signals
        .map((sig) => `${sig.name ?? 'signal'}: ${sig.detail?.error ? sig.detail.error : sig.value ?? 'n/a'}`)
        .join(' · '),
      meta: report.forensics.disclaimer ? [report.forensics.disclaimer] : undefined,
    });
  }

  const candidates = report.matches ?? report.candidates ?? [];
  candidates.forEach((c, i) => {
    entries.push({
      id: `cand-${i}`,
      phase: `RANK #${i + 1}`,
      title: c.place ?? `Candidate ${i + 1}`,
      status: c.confidence === 'high' ? 'ok' : c.confidence === 'medium' ? 'info' : 'warn',
      detail: c.reason || 'Matched visual features.',
      meta: [
        c.confidence ? `confidence: ${c.confidence}` : '',
        c.granularity ? `granularity: ${c.granularity}` : '',
        typeof c.latitude === 'number' && typeof c.longitude === 'number' ? `${c.latitude.toFixed(5)}, ${c.longitude.toFixed(5)}` : '',
        c.radius ? `±${c.radius >= 1000 ? `${(c.radius / 1000).toFixed(1)} km` : `${c.radius} m`}` : '',
      ].filter(Boolean),
    });
  });

  if (report.uncertainty) {
    entries.push({
      id: 'uncertainty',
      phase: 'ASSESSMENT',
      title: 'Uncertainty & verification note',
      status: 'warn',
      detail: report.uncertainty,
    });
  }

  return entries;
}
