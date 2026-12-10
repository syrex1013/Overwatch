import { useEffect } from 'react';
import { motion } from 'framer-motion';
import { ChevronLeft, ChevronRight, Columns2, ExternalLink, X } from 'lucide-react';
import { overlayVariants } from '@/lib/motion';
import type { Candidate, Source } from '@/lib/types';

interface Props {
  source: Source | null;
  candidates: Candidate[];
  selectedIndex: number;
  review: 'Unreviewed' | 'Confirmed' | 'Dismissed';
  onSelect(index: number): void;
  onReview(status: 'Unreviewed' | 'Confirmed' | 'Dismissed'): void;
  onClose(): void;
}

export function SplitComparison({ source, candidates, selectedIndex, review, onSelect, onReview, onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && selectedIndex > 0) onSelect(selectedIndex - 1);
      if (e.key === 'ArrowRight' && selectedIndex < candidates.length - 1) onSelect(selectedIndex + 1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onSelect, selectedIndex, candidates.length]);

  const candidate = candidates[selectedIndex] ?? candidates[0];
  if (!candidate) return null;
  const ref = candidate.reference;
  const coords = typeof candidate.latitude === 'number' && typeof candidate.longitude === 'number'
    ? `${candidate.latitude.toFixed(4)}, ${candidate.longitude.toFixed(4)}`
    : 'Coordinates unavailable';

  return (
    <motion.div role="dialog" aria-modal="true" aria-label="Split comparison" variants={overlayVariants} initial="initial" animate="animate" exit="exit" className="fixed inset-0 z-50 grid grid-cols-1 overflow-y-auto bg-[#09090b] md:grid-cols-2 md:overflow-hidden">
      {/* Left: Uploaded Query Image + Floating Original Result Card */}
      <div className="relative flex min-h-[50dvh] items-center justify-center overflow-hidden border-b border-white/10 bg-[#050507] p-4 md:min-h-0 md:border-b-0 md:border-r">
        {source?.url ? (
          <img src={source.url} alt={source.name} className="max-h-full max-w-full rounded-lg object-contain" />
        ) : (
          <p className="text-xs text-muted">No source image loaded</p>
        )}

        <div className="absolute bottom-5 left-1/2 w-[310px] -translate-x-1/2 rounded-xl border border-black/10 bg-white p-3.5 text-zinc-900 shadow-2xl">
          <p className="text-[11px] font-medium text-zinc-500">Original result</p>
          <p className="mt-0.5 truncate text-sm font-semibold text-zinc-950">{candidate.place ?? coords}</p>
          <p className="font-mono text-xs text-zinc-600">{coords}</p>
          <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-zinc-200 pt-2.5">
            <select
              value={review}
              onChange={(e) => onReview(e.target.value as 'Unreviewed' | 'Confirmed' | 'Dismissed')}
              aria-label="Review status"
              className="rounded-md border border-zinc-300 bg-zinc-50 px-2 py-1 text-xs font-medium text-zinc-800"
            >
              <option value="Unreviewed">Unreviewed</option>
              <option value="Confirmed">Confirmed</option>
              <option value="Dismissed">Dismissed</option>
            </select>
            <button type="button" onClick={() => onReview('Confirmed')}
              className="cursor-pointer rounded-md border border-zinc-300 px-2.5 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100">
              Confirm match
            </button>
          </div>
        </div>
      </div>

      {/* Right: Reference Match Image + Raven Floating Controls */}
      <div className="relative flex min-h-[50dvh] items-center justify-center overflow-hidden bg-[#0c0c10] p-4 md:min-h-0">
        {ref?.imageUrl ? (
          <motion.img key={ref.imageUrl} src={ref.imageUrl} alt={candidate.place ?? 'Reference view'} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.25 }} className="max-h-full max-w-full rounded-lg object-contain" />
        ) : (
          <div className="max-w-sm rounded-xl border border-white/10 bg-surface p-6 text-center">
            <p className="text-sm font-medium text-fg">No reference photograph attached</p>
            <p className="mt-1 text-xs text-muted">{candidate.reason ?? 'This candidate was inferred from regional visual signals.'}</p>
          </div>
        )}

        {/* Top-right floating controls */}
        <div className="absolute right-4 top-4 flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-zinc-900 shadow-lg">
            <Columns2 size={13} /> Split View
          </span>
          <button type="button" onClick={onClose} aria-label="Close split comparison"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-white text-zinc-900 shadow-lg hover:bg-zinc-200">
            <X size={15} />
          </button>
        </div>

        {/* Bottom-left reference metadata */}
        <div className="absolute bottom-5 left-5 max-w-xs rounded-xl border border-white/10 bg-[#121216]/90 p-3 text-xs backdrop-blur-md">
          <p className="text-[10px] uppercase tracking-wider text-muted">Reference source</p>
          <p className="mt-0.5 font-medium text-fg">{ref?.author ?? ref?.sourceLabel ?? ref?.source ?? 'Local gallery'}</p>
          <p className="mt-0.5 font-mono text-[11px] text-muted">
            {[ref?.similarity != null ? `${Math.round(ref.similarity * 100)}% sim` : '', ref?.inliers != null ? `${ref.inliers} inliers` : '', ref?.license ?? ''].filter(Boolean).join(' · ') || coords}
          </p>
          {ref?.licenseUrl && (
            <a href={ref.licenseUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-[11px] text-accent hover:underline">
              License <ExternalLink size={10} />
            </a>
          )}
        </div>

        {/* Bottom-right Result pager */}
        <div className="absolute bottom-5 right-5 flex items-center gap-2 rounded-lg border border-white/10 bg-[#121216]/95 px-3 py-1.5 text-xs text-fg shadow-xl backdrop-blur-md">
          <span className="font-mono text-muted">Result {selectedIndex + 1} of {candidates.length}</span>
          <button type="button" disabled={selectedIndex <= 0} onClick={() => onSelect(selectedIndex - 1)}
            className="cursor-pointer rounded p-0.5 text-muted hover:bg-white/10 hover:text-fg disabled:opacity-30">
            <ChevronLeft size={14} />
          </button>
          <button type="button" disabled={selectedIndex >= candidates.length - 1} onClick={() => onSelect(selectedIndex + 1)}
            className="cursor-pointer rounded p-0.5 text-muted hover:bg-white/10 hover:text-fg disabled:opacity-30">
            <ChevronRight size={14} />
          </button>
        </div>
      </div>
    </motion.div>
  );
}
