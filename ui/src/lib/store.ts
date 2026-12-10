import { create } from 'zustand';
import { SAMPLE, fetchSampleReport, locate, validateImage } from './api';
import { stageDetail } from './geo';
import type { Notice, Report, Source } from './types';

const IDLE: Notice = { title: 'Awaiting an image', details: 'Analyze a source to see ranked locations and the clues behind them.' };

interface State {
  source: Source | null;
  running: boolean;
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
      source: next, report: null, sample: false, selectedIndex: -1, reviews: {},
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
    if (get().running) return;
    const demo: Source = { ...SAMPLE };
    get().setSource(demo);
    try {
      const report = await fetchSampleReport();
      if (get().source === demo && !get().running) applyReport(report, true);
    } catch (error) {
      if (get().source === demo && !get().running) {
        set({ notice: { title: 'Example could not load', details: (error as Error).message, error: true } });
      }
    }
  },

  async analyze() {
    const { running, source, forensics, lublinOnly } = get();
    if (running || !source) return;
    controller = new AbortController();
    set({ running: true, report: null, sample: false, selectedIndex: -1,
      notice: { title: 'Analyzing the image', details: 'Checking local Lublin reference photos and looking for geographic clues.' } });
    try {
      const body: Blob = source.file ?? (await fetch(source.url).then((r) => {
        if (!r.ok) throw new Error('Source image could not be read.');
        return r.blob();
      }));
      await locate(body, { forensics, lublinOnly }, (report) => {
        applyReport(report, false);
        if (report.status === 'searching') {
          set({ notice: { title: 'Analyzing the image', details: 'Top matches shown. Confirming the scene geometry…' } });
        }
      }, controller.signal);
    } catch (error) {
      if ((error as Error).name !== 'AbortError') {
        set({ report: null, notice: { title: 'Analysis could not finish', details: (error as Error).message || 'Check OMP and retry the analysis.', error: true } });
      }
    } finally {
      set({ running: false });
    }
  },

  cancel() {
    controller?.abort();
    controller = null;
    set({ running: false, notice: { title: 'Analysis cancelled', details: 'Select Analyze image to run again.' } });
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
