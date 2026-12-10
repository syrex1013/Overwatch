import { Suspense, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle, ArrowRight, Check, Columns2, Copy, Download, Expand,
  FileImage, Map as MapIcon, Plus, ShieldCheck, Sparkles, Upload, X,
} from 'lucide-react';
import { AnalysisProgressBar } from '@/components/ui/analysis-progress';
import { Modal } from '@/components/ui/modal';
import { LoadingState, Skeleton, Spinner } from '@/components/ui/spinner';
import { listItemVariants, popVariants } from '@/lib/motion';
import { radiusLabel } from '@/lib/geo';
import { useStore } from '@/lib/store';
import type { Candidate } from '@/lib/types';
import { cn } from '@/lib/utils';
import { Boundary, Map3D, useResolvedMatches } from './Adapters';
import { CandidateMapFallback } from './CandidateMapFallback';
import { SplitComparison } from './SplitComparison';

function SimilarityRing({ pct, size = 18 }: { pct: number; size?: number }) {
  const r = (size - 3) / 2;
  const c = 2 * Math.PI * r;
  const offset = c - (Math.max(0, Math.min(100, pct)) / 100) * c;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90 shrink-0" aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth={2.2} />
      <motion.circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#22c55e" strokeWidth={2.2}
        strokeDasharray={c} strokeLinecap="round"
        initial={false} animate={{ strokeDashoffset: offset }} transition={{ type: 'spring', stiffness: 120, damping: 22 }} />
    </svg>
  );
}

function candidateTitle(c: Candidate, idx: number): string {
  if (c.place) return c.place;
  if (typeof c.latitude === 'number' && typeof c.longitude === 'number') {
    return `${c.latitude.toFixed(5)}, ${c.longitude.toFixed(5)}`;
  }
  return `Candidate ${idx + 1}`;
}

function similarityPct(c: Candidate): number {
  if (typeof c.reference?.similarity === 'number') return Math.round(c.reference.similarity * 100);
  if (c.confidence === 'high') return 94;
  if (c.confidence === 'medium') return 72;
  return 44;
}

export function LocatePage() {
  const source = useStore((s) => s.source);
  const running = useStore((s) => s.running);
  const loadingSample = useStore((s) => s.loadingSample);
  const progress = useStore((s) => s.progress);
  const notice = useStore((s) => s.notice);
  const report = useStore((s) => s.report);
  const selectedIndex = useStore((s) => s.selectedIndex);
  const lublinOnly = useStore((s) => s.lublinOnly);
  const forensics = useStore((s) => s.forensics);
  const reviews = useStore((s) => s.reviews);
  const setLublinOnly = useStore((s) => s.setLublinOnly);
  const setForensics = useStore((s) => s.setForensics);
  const selectFile = useStore((s) => s.selectFile);
  const setSource = useStore((s) => s.setSource);
  const loadSample = useStore((s) => s.loadSample);
  const analyze = useStore((s) => s.analyze);
  const cancel = useStore((s) => s.cancel);
  const select = useStore((s) => s.select);
  const setReview = useStore((s) => s.setReview);

  const matches = useResolvedMatches();
  const active = matches[selectedIndex] ?? matches[0] ?? null;

  const [mapMode, setMapMode] = useState<'3d' | 'flat'>('3d');
  const [map3dFailed, setMap3dFailed] = useState(false);
  const [modalOpen, setModalOpen] = useState(true);
  const [modalTab, setModalTab] = useState<'upload' | 'existing'>('upload');
  const [summaryDismissed, setSummaryDismissed] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [signalsOpen, setSignalsOpen] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (report && matches.length > 0) {
      setModalOpen(false);
      setSummaryDismissed(false);
    }
  }, [report, matches.length]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith('image/'));
      if (file) {
        selectFile(file);
        setModalOpen(true);
        setModalTab('upload');
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [selectFile]);

  const copyCoords = async (c: Candidate, idx: number) => {
    if (typeof c.latitude !== 'number' || typeof c.longitude !== 'number') return;
    await navigator.clipboard?.writeText(`${c.latitude.toFixed(6)}, ${c.longitude.toFixed(6)}`);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 1400);
  };

  const downloadJson = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${source?.name ?? 'imageosint'}-report.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      selectFile(file);
      setModalOpen(true);
      setModalTab('upload');
    }
  };

  // Flat mode is the same MapLibre basemap top-down (roads + labels);
  // the local canvas is only the offline fallback when tiles fail.
  const useFlat = map3dFailed;

  return (
    <div
      className="relative flex h-full w-full flex-col overflow-hidden bg-[#09090b] md:flex-row"
      onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
      onDragLeave={() => setDragActive(false)}
      onDrop={handleDrop}
    >
      {/* Full-bleed Map Stage */}
      <div className="relative min-h-[300px] min-w-0 flex-1">
        {useFlat ? (
          <CandidateMapFallback candidate={active} matches={matches} />
        ) : (
          <Boundary
            fallback={<CandidateMapFallback candidate={active} matches={matches} />}
            onError={() => setMap3dFailed(true)}
          >
            <Suspense fallback={<LoadingState label="Loading 3D map…" description="Building the terrain view." />}>
              <Map3D
                candidates={matches}
                selectedIndex={selectedIndex}
                onSelect={select}
                mode="locate"
                flat={mapMode === 'flat'}
                onLoadError={() => setMap3dFailed(true)}
              />
            </Suspense>
          </Boundary>
        )}

        {/* Top-left floating toolbar */}
        <div className="absolute left-3 top-3 z-20 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setModalOpen((v) => !v)}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-[#141418]/95 px-3 text-xs font-medium text-fg shadow-lg backdrop-blur-md hover:bg-[#1e1e24]">
            <Plus size={14} /> {source ? 'Source / Search' : 'New lookup'}
          </button>

          <div className="flex overflow-hidden rounded-lg border border-white/10 bg-[#141418]/95 shadow-lg backdrop-blur-md">
            <button type="button" onClick={() => { setMap3dFailed(false); setMapMode('3d'); }}
              className={cn('cursor-pointer px-2.5 py-1.5 text-xs font-medium transition-colors',
                mapMode === '3d' ? 'bg-white text-zinc-950' : 'text-muted hover:text-fg')}>
              3D Isometric
            </button>
            <button type="button" onClick={() => setMapMode('flat')}
              className={cn('cursor-pointer px-2.5 py-1.5 text-xs font-medium transition-colors',
                mapMode === 'flat' ? 'bg-white text-zinc-950' : 'text-muted hover:text-fg')}>
              Flat Vector
            </button>
          </div>

          {running && (
            <span className="inline-flex max-w-[60vw] items-center gap-1.5 rounded-lg border border-accent/40 bg-surface px-2.5 py-1.5 font-mono text-[11px] text-accent">
              <Spinner size={12} /> <span className="truncate">{progress.label || 'Analyzing…'}</span>
            </span>
          )}
          {loadingSample && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-accent/40 bg-surface px-2.5 py-1.5 font-mono text-[11px] text-accent">
              <Spinner size={12} /> Loading sample…
            </span>
          )}
        </div>

        {/* Floating Result Summary Card (top-right of map area, matching Raven screenshot 4) */}
        <AnimatePresence>
        {active && !summaryDismissed && !modalOpen && (
          <motion.div
            variants={popVariants} initial="initial" animate="animate" exit="exit"
            className="absolute right-3 top-3 z-20 hidden w-[300px] rounded-lg border border-border bg-surface p-3.5 shadow-xl lg:block">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-fg">
                <SimilarityRing pct={similarityPct(active)} size={20} />
                <span>{similarityPct(active)}%</span>
                <span className="text-muted font-normal">Result {selectedIndex + 1}</span>
              </div>
              <button type="button" onClick={() => setSummaryDismissed(true)} aria-label="Dismiss summary"
                className="cursor-pointer rounded p-0.5 text-muted hover:bg-white/10 hover:text-fg">
                <X size={14} />
              </button>
            </div>
            <ul className="mt-2.5 space-y-1 text-xs text-muted">
              <li>• Likely area: <strong className="text-fg font-medium">{candidateTitle(active, selectedIndex)}</strong></li>
              {active.radius != null && <li>• Approximate location within <strong className="text-fg font-medium">{radiusLabel(active.radius)}</strong> radius</li>}
              {matches.length > 1 && <li className="text-ok">• {matches.length} ranked candidates available</li>}
            </ul>
            <button type="button" onClick={() => setSplitOpen(true)}
              className="mt-3 flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md bg-white text-xs font-semibold text-zinc-950 transition-opacity hover:opacity-90">
              <Columns2 size={13} /> Open Split Comparison
            </button>
          </motion.div>
        )}
        </AnimatePresence>

        {/* Lookup modal: Radix dialog with Framer Motion enter/exit animations. */}
        <Modal
          open={modalOpen}
          onOpenChange={setModalOpen}
          title="Lookup"
          description="Geolocate an image from visual landmarks and terrain."
          closable={!!report && !running && !loadingSample}
          footer={
            <div className="grid grid-cols-2 text-xs">
              <button type="button" disabled={running || loadingSample} onClick={() => setModalTab('upload')}
                className={cn('flex cursor-pointer items-center justify-center gap-1.5 border-b-2 py-3 font-medium transition-colors disabled:opacity-40',
                  modalTab === 'upload' ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg')}>
                <Upload size={13} aria-hidden="true" /> Upload
              </button>
              <button type="button" disabled={running || loadingSample} onClick={() => setModalTab('existing')}
                className={cn('flex cursor-pointer items-center justify-center gap-1.5 border-b-2 py-3 font-medium transition-colors disabled:opacity-40',
                  modalTab === 'existing' ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg')}>
                <FileImage size={13} aria-hidden="true" /> Existing
              </button>
            </div>
          }
        >
              <div className="p-5">
                {modalTab === 'upload' ? (
                  <div className="space-y-4">
                    <div>
                      <h2 className="text-sm font-medium text-fg">Geolocate an image</h2>
                      <p className="mt-0.5 text-xs text-muted">Drop, paste, or select a photo to match visual landmarks and terrain.</p>
                    </div>

                    <div
                      onClick={() => inputRef.current?.click()}
                      className={cn(
                        'flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-6 text-center transition-colors',
                        dragActive ? 'border-accent bg-accent/10' : 'border-white/15 bg-black/35 hover:border-white/30',
                      )}
                    >
                      <input
                        ref={inputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => { selectFile(e.target.files?.[0]); e.target.value = ''; }}
                      />
                      {source ? (
                        <div className="flex w-full items-center gap-3 text-left">
                          <img src={source.url} alt={source.name} className="h-14 w-14 shrink-0 rounded-lg object-cover border border-white/10" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-medium text-fg">{source.name}</p>
                            <p className="text-[11px] text-muted">{source.label} · Click to replace</p>
                          </div>
                          <button type="button" onClick={(ev) => { ev.stopPropagation(); setSource(null); }}
                            className="cursor-pointer rounded p-1 text-muted hover:bg-white/10 hover:text-fg" aria-label="Clear image">
                            <X size={14} />
                          </button>
                        </div>
                      ) : (
                        <>
                          <Upload size={20} className="text-muted" />
                          <p className="text-xs font-medium text-fg">Drop image here or click to browse</p>
                          <p className="text-[11px] text-muted">JPEG, PNG or WebP up to 12 MiB · Ctrl/Cmd+V supported</p>
                        </>
                      )}
                    </div>

                    <div className="space-y-2.5 border-t border-white/10 pt-3 text-xs">
                      <label className="flex cursor-pointer items-center justify-between">
                        <span className="text-muted">Lublin local reference index</span>
                        <input type="checkbox" checked={lublinOnly} onChange={(e) => setLublinOnly(e.target.checked)} className="h-4 w-4 accent-cyan-400" />
                      </label>
                      <label className="flex cursor-pointer items-center justify-between">
                        <span className="text-muted">Run forensic authenticity signals</span>
                        <input type="checkbox" checked={forensics} onChange={(e) => setForensics(e.target.checked)} className="h-4 w-4 accent-cyan-400" />
                      </label>
                    </div>

                    {notice?.error && (
                      <div className="flex items-start gap-2 rounded-lg border border-danger/40 bg-danger/10 p-2.5 text-xs text-danger">
                        <AlertCircle size={14} className="mt-0.5 shrink-0" />
                        <span>{notice.details}</span>
                      </div>
                    )}

                    <AnimatePresence initial={false}>
                      {running && (
                        <motion.div
                          key="run-progress"
                          variants={popVariants} initial="initial" animate="animate" exit="exit"
                          className="rounded-lg border border-border bg-black/30 p-3"
                        >
                          <AnalysisProgressBar progress={progress} active={running} />
                        </motion.div>
                      )}
                    </AnimatePresence>

                    {running ? (
                      <button type="button" onClick={cancel}
                        className="flex h-10 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/10 text-xs font-semibold text-fg hover:bg-white/15">
                        <Spinner size={14} /> Cancel analysis
                      </button>
                    ) : (
                      <button type="button" disabled={!source} onClick={() => void analyze()}
                        className="flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-white text-xs font-semibold text-zinc-950 transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40">
                        Run lookup <ArrowRight size={14} />
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div>
                      <h2 className="text-sm font-medium text-fg">Existing sample case</h2>
                      <p className="mt-0.5 text-xs text-muted">Load the built-in Cracow Gate (Brama Krakowska, Lublin) benchmark photo and verified reference report.</p>
                    </div>
                    <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-black/40 p-3">
                      <img src="/assets/lublin-example.jpg" alt="Cracow Gate" className="h-14 w-14 rounded-lg object-cover" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-fg">Cracow Gate (Brama Krakowska)</p>
                        <p className="text-[11px] text-muted">Lublin, Poland · CosPlace + LightGlue</p>
                      </div>
                    </div>
                    <button type="button" disabled={loadingSample || running} onClick={() => void loadSample()} aria-busy={loadingSample || undefined}
                      className="flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-white text-xs font-semibold text-zinc-950 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60">
                      {loadingSample ? <><Spinner size={14} /> Loading sample…</> : <>Load sample case <ArrowRight size={14} /></>}
                    </button>
                    <AnimatePresence initial={false}>
                      {loadingSample && (
                        <motion.div key="sample-progress" variants={popVariants} initial="initial" animate="animate" exit="exit">
                          <AnalysisProgressBar progress={progress} active={loadingSample} compact />
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}
              </div>
        </Modal>

        {/* Drag-and-drop affordance over the map stage. */}
        <AnimatePresence>
          {dragActive && (
            <motion.div
              variants={popVariants} initial="initial" animate="animate" exit="exit"
              className="pointer-events-none absolute inset-3 z-40 flex items-center justify-center rounded-lg border-2 border-dashed border-accent bg-bg/70"
              aria-hidden="true"
            >
              <span className="flex items-center gap-2 text-sm font-medium text-fg">
                <Upload size={16} className="text-accent" /> Drop image to load it
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Right Docked Raven Results Panel (Screenshot 4) */}
      <aside className="flex max-h-[45vh] w-full shrink-0 flex-col border-t border-white/10 bg-[#0c0c0f] md:max-h-none md:w-[340px] md:border-l md:border-t-0 xl:w-[370px]">
        {/* Top Evidence Header */}
        <div className="border-b border-white/10 p-3.5">
          <div className="mb-2 flex items-center justify-end">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-amber-400">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" /> Experimental
            </span>
          </div>
          <div className="flex items-start gap-3">
            <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-black">
              {source?.url ? (
                <>
                  <img src={source.url} alt={source.name} className="h-full w-full object-cover" />
                  <button type="button" onClick={() => setSplitOpen(true)} title="Expand split view" aria-label="Expand split view"
                    className="absolute right-1 top-1 flex h-6 w-6 cursor-pointer items-center justify-center rounded bg-black/70 text-white hover:bg-black">
                    <Expand size={11} />
                  </button>
                </>
              ) : (
                <div className="flex h-full w-full items-center justify-center text-muted"><MapIcon size={18} /></div>
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <p className="truncate text-xs font-medium text-fg">{source?.name ?? 'No image loaded'}</p>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" onClick={() => { setModalOpen(true); setModalTab('upload'); }}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-white/12 bg-white/5 px-2.5 text-[11px] font-medium text-fg hover:bg-white/10">
                  <Upload size={11} /> Replace
                </button>
                <button type="button" disabled={!report} onClick={downloadJson}
                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-white/12 bg-white/5 px-2.5 text-[11px] font-medium text-fg hover:bg-white/10 disabled:opacity-35">
                  <Download size={11} /> Export JSON
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Results Count + Signals Toggle */}
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-2 text-xs">
          <span className="text-muted">{matches.length} {matches.length === 1 ? 'result' : 'results'}</span>
          {report && (
            <button type="button" onClick={() => setSignalsOpen((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-accent hover:underline">
              <Sparkles size={11} /> {signalsOpen ? 'Hide clues' : `Clues (${report.clues?.length ?? 0})`}
            </button>
          )}
        </div>

        {/* Scrollable Ranked Candidates + Signals */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          <AnimatePresence initial={false}>
          {signalsOpen && report && (
            <motion.div
              key="signals"
              variants={popVariants} initial="initial" animate="animate" exit="exit"
              className="mb-3 space-y-2 rounded-lg border border-border bg-black/40 p-3 text-xs">
              <p className="font-mono text-[10px] uppercase tracking-wider text-muted">Extracted Signals</p>
              {report.clues?.length ? (
                <ul className="space-y-1 text-fg/90">
                  {report.clues.map((clue) => <li key={clue}>• {clue}</li>)}
                </ul>
              ) : <p className="text-muted">No visual clues recorded.</p>}

              {report.forensics?.signals?.length ? (
                <div className="border-t border-white/10 pt-2">
                  <p className="mb-1 flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider text-muted">
                    <ShieldCheck size={11} /> Forensics
                  </p>
                  {report.forensics.signals.map((sig, idx) => (
                    <p key={idx} className="text-[11px] text-muted">{sig.name}: <span className="text-fg">{sig.detail?.error ?? sig.value ?? 'ok'}</span></p>
                  ))}
                </div>
              ) : null}

              {report.uncertainty && <p className="border-t border-white/10 pt-2 text-[11px] text-amber-300/90">{report.uncertainty}</p>}
            </motion.div>
          )}
          </AnimatePresence>

          {(running || loadingSample) && matches.length === 0 && (
            <div className="space-y-2" role="status" aria-label="Loading results">
              {[0, 1, 2].map((i) => (
                <div key={i} className="space-y-2 rounded-lg border border-border bg-white/[0.02] p-3">
                  <Skeleton className="h-3.5 w-2/3" />
                  <Skeleton className="h-3 w-1/3" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              ))}
              <p className="flex items-center justify-center gap-2 pt-1 text-[11px] text-muted">
                <Spinner size={12} className="text-accent" /> {running ? (progress.label || 'Analyzing…') : 'Loading sample case…'}
              </p>
            </div>
          )}

          {matches.length === 0 && !running && !loadingSample && (
            <div className="rounded-lg border border-border bg-white/[0.02] p-4 text-center">
              <p className="text-xs font-medium text-fg">{notice?.title ?? 'Awaiting lookup'}</p>
              <p className="mt-1 text-[11px] text-muted">{notice?.details ?? 'Upload an image or load the sample case.'}</p>
            </div>
          )}

          {matches.map((c, idx) => {
            const isSelected = idx === selectedIndex;
            const pct = similarityPct(c);
            const hasCoords = typeof c.latitude === 'number' && typeof c.longitude === 'number';
            const review = reviews[idx] ?? 'Unreviewed';

            return (
              <motion.div
                key={`${c.place ?? 'cand'}-${idx}`}
                custom={idx}
                variants={listItemVariants}
                initial="initial"
                animate="animate"
                onClick={() => select(idx)}
                className={cn(
                  'cursor-pointer rounded-lg border p-3 transition-colors',
                  isSelected
                    ? 'border-accent/70 bg-accent/[0.07]'
                    : 'border-white/10 bg-white/[0.02] hover:border-white/20',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-0.5 font-mono text-xs text-muted">{idx + 1}</span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-fg">{candidateTitle(c, idx)}</p>
                      <p className="truncate text-[11px] text-muted">{c.granularity ?? 'region'}{c.radius ? ` · ±${radiusLabel(c.radius)}` : ''}</p>
                    </div>
                  </div>
                  <select
                    value={review}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => setReview(idx, e.target.value as 'Unreviewed' | 'Confirmed' | 'Dismissed')}
                    aria-label={`Review status for candidate ${idx + 1}`}
                    className="shrink-0 rounded border border-white/12 bg-black/50 px-1.5 py-0.5 text-[10px] text-muted"
                  >
                    <option value="Unreviewed">Unreviewed</option>
                    <option value="Confirmed">Confirmed</option>
                    <option value="Dismissed">Dismissed</option>
                  </select>
                </div>

                <div className="mt-2 flex items-center gap-2">
                  <SimilarityRing pct={pct} size={16} />
                  <span className="text-xs font-medium text-fg">{pct}% similarity</span>
                </div>

                {hasCoords && (
                  <div className="mt-2 flex items-center gap-1.5 font-mono text-[11px] text-muted">
                    <span>{c.latitude!.toFixed(6)}, {c.longitude!.toFixed(6)}</span>
                    <button type="button" onClick={(e) => { e.stopPropagation(); void copyCoords(c, idx); }}
                      aria-label="Copy coordinates" className="cursor-pointer rounded p-0.5 hover:bg-white/10 hover:text-fg">
                      {copiedIdx === idx ? <Check size={11} className="text-ok" /> : <Copy size={11} />}
                    </button>
                  </div>
                )}

                {isSelected && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setSplitOpen(true); }}
                    className="mt-2.5 flex h-8 w-full cursor-pointer items-center justify-center rounded-md bg-white text-xs font-semibold text-zinc-950 hover:opacity-90"
                  >
                    Inspect in Split View
                  </button>
                )}
              </motion.div>
            );
          })}
        </div>

        {/* Bottom Pinned Action */}
        <div className="border-t border-white/10 p-3">
          <button type="button" disabled={!active} onClick={() => setSplitOpen(true)}
            className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] text-xs font-medium text-fg hover:bg-white/10 disabled:opacity-35">
            <Columns2 size={13} /> Compare Street Reference
          </button>
        </div>
      </aside>

      <AnimatePresence>
        {splitOpen && active && (
          <SplitComparison
            key="split-comparison"
            source={source}
            candidates={matches}
            selectedIndex={selectedIndex >= 0 ? selectedIndex : 0}
            review={reviews[selectedIndex >= 0 ? selectedIndex : 0] ?? 'Unreviewed'}
            onSelect={select}
            onReview={(status) => setReview(selectedIndex >= 0 ? selectedIndex : 0, status)}
            onClose={() => setSplitOpen(false)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
