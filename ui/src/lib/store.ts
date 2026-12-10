import { create } from 'zustand';
import { SAMPLE, fetchSampleReport, locate, validateImage } from './api';
import { stageDetail } from './geo';
import {
  IDLE_PROGRESS,
  progressFromReport,
  startProgress,
  type AnalysisProgress,
} from './progress';
import type { Notice, Report, Source } from './types';

const IDLE: Notice = { title: 'Awaiting an image', details: 'Analyze a source to see ranked locations and the clues behind them.' };

interface State {
  source: Source | null;
  running: boolean;
  loadingSample: boolean;
  progress: AnalysisProgress;
  notice: Notice | null;
  report: Report | null;
  sample: boolean;
  selectedIndex: number;
  lublinOnly: boolean;
  forensics: boolean;
  reviews: Record<number, 'Unreviewed' | 'Confirmed' | 'Dismissed'>;
  setLublinOnly(v: boolean): void;
  setForensics(v: boolean): void;
  setSource(next: Source | null): void;
  selectFile(file: File | null | undefined): boolean;
  loadSample(): Promise<void>;
  analyze(): Promise<void>;
  cancel(): void;
  select(index: number): void;
  setReview(index: number, status: 'Unreviewed' | 'Confirmed' | 'Dismissed'): void;
}

let controller: AbortController | null = null;

export const visibleMatches = (report: Report | null) => (report ? (report.matches ?? report.candidates ?? []).slice(0, 5) : []);

export const useStore = create<State>((set, get) => ({
  source: null,
  running: false,
  loadingSample: false,
  progress: IDLE_PROGRESS,
  notice: IDLE,
  report: null,
  sample: false,
  selectedIndex: -1,
  lublinOnly: true,
  forensics: false,
  reviews: {},
  setLublinOnly: (lublinOnly) => set({ lublinOnly }),
  setForensics: (forensics) => set({ forensics }),

  setSource(next) {
    const prev = get().source;
    if (prev?.file) URL.revokeObjectURL(prev.url);
    set({
      source: next, report: null, sample: false, selectedIndex: -1, reviews: {}, progress: IDLE_PROGRESS,
      notice: next
        ? { title: 'Ready to analyze', details: 'Select Analyze image to generate location candidates.' }
        : IDLE,
    });
  },

  selectFile(file) {
    if (!file || get().running) return false;
    const problem = validateImage(file);
    if (problem) {
      set({ notice: { title: 'Image could not be loaded', details: problem, error: true } });
      return false;
    }
    get().setSource({ file, url: URL.createObjectURL(file), name: file.name, label: 'Loaded' });
    return true;
  },

  async loadSample() {
    if (get().running || get().loadingSample) return;
    const demo: Source = { ...SAMPLE };
    get().setSource(demo);
    set({ loadingSample: true, progress: { ...startProgress(), label: 'Loading sample case…' } });
    try {
      const report = await fetchSampleReport();
      if (get().source === demo && !get().running) {
        applyReport(report, true);
        set({ progress: { value: 100, indeterminate: false, label: 'Sample case loaded', completed: [], activeStage: null, startedAt: get().progress.startedAt } });
      }
    } catch (error) {
      if (get().source === demo && !get().running) {
        set({ notice: { title: 'Example could not load', details: (error as Error).message, error: true }, progress: IDLE_PROGRESS });
      }
    } finally {
      if (get().source === demo) set({ loadingSample: false });
    }
  },

  async analyze() {
    const { running, source, forensics, lublinOnly } = get();
    if (running || !source) return;
    controller = new AbortController();
    const started = startProgress();
    set({ running: true, progress: started, report: null, sample: false, selectedIndex: -1,
      notice: { title: 'Analyzing the image', details: 'Checking local Lublin reference photos and looking for geographic clues.' } });
    try {
      const body: Blob = source.file ?? (await fetch(source.url).then((r) => {
        if (!r.ok) throw new Error('Source image could not be read.');
        return r.blob();
      }));
      await locate(body, { forensics, lublinOnly }, (report) => {
        applyReport(report, false);
        set({ progress: progressFromReport(report.stages, report.status, started.startedAt) });
        if (report.status === 'searching') {
          set({ notice: { title: 'Analyzing the image', details: 'Top matches shown. Confirming the scene geometry…' } });
        }
      }, controller.signal);
      // A successful run always ends at 100, even if the final report
      // carried no stages to count.
      set((s) => (s.progress.value === 100 ? s : {
        progress: { ...s.progress, value: 100, indeterminate: false, label: 'Analysis complete', activeStage: null },
      }));
    } catch (error) {
      if ((error as Error).name !== 'AbortError') {
        set({
          report: null, progress: IDLE_PROGRESS,
          notice: { title: 'Analysis could not finish', details: (error as Error).message || 'Check OMP and retry the analysis.', error: true },
        });
      }
    } finally {
      set({ running: false });
    }
  },

  cancel() {
    controller?.abort();
    controller = null;
    set({ running: false, progress: IDLE_PROGRESS, notice: { title: 'Analysis cancelled', details: 'Select Analyze image to run again.' } });
  },

  select: (selectedIndex) => set({ selectedIndex }),
  setReview: (index, status) => set((s) => ({ reviews: { ...s.reviews, [index]: status } })),
}));

function applyReport(report: Report, sample: boolean) {
  const matches = visibleMatches(report);
  set_({
    report, sample,
    selectedIndex: matches.length ? 0 : -1,
    notice: matches.length ? null
      : { title: 'No location candidates', details: stageDetail(report.stages) },
  });
}
const set_ = (partial: Partial<State>) => useStore.setState(partial);
