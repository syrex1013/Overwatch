import { describe, expect, it } from 'vitest';
import {
  formatElapsed,
  progressFromReport,
  startProgress,
  stageLabel,
} from './progress';
import type { Stage } from './types';

const stages = (...ids: string[]): Stage[] => ids.map((stage) => ({ stage, status: 'match' }));

describe('progressFromReport', () => {
  it('completes on a bare final report with no stages', () => {
    const p = progressFromReport(undefined, undefined, 1000);
    expect(p.value).toBe(100);
    expect(p.indeterminate).toBe(false);
  });

  it('stays indeterminate while searching with no completed stages', () => {
    const p = progressFromReport([], 'searching', 1000);
    expect(p.indeterminate).toBe(true);
    expect(p.value).toBeNull();
    expect(p.label).toContain('Confirming');
  });

  it('counts completed pipeline stages and clamps below 100 while searching', () => {
    const p = progressFromReport(stages('exif', 'text', 'gallery'), 'searching', 1000);
    expect(p.completed).toEqual(['exif', 'text', 'gallery']);
    expect(p.value).toBeGreaterThan(0);
    expect(p.value).toBeLessThan(100);
    expect(p.indeterminate).toBe(false);
    expect(p.activeStage).toBe('gallery');
    expect(p.label).toContain(stageLabel('gallery'));
  });

  it('ignores unknown stages for the percentage but keeps the label honest', () => {
    const p = progressFromReport(stages('mystery'), 'searching', 1000);
    expect(p.completed).toEqual([]);
    expect(p.indeterminate).toBe(true);
  });

  it('completes at 100 on the final report (no status field)', () => {
    const p = progressFromReport(stages('exif', 'verify', 'geocode'), undefined, 1000);
    expect(p.value).toBe(100);
    expect(p.indeterminate).toBe(false);
    expect(p.activeStage).toBeNull();
    expect(p.completed).toEqual(['exif', 'verify', 'geocode']);
  });

  it('preserves startedAt so elapsed time keeps counting', () => {
    const p = progressFromReport(stages('exif'), 'searching', 4242);
    expect(p.startedAt).toBe(4242);
  });
});

describe('startProgress and formatElapsed', () => {
  it('starts indeterminate with a timestamp', () => {
    const p = startProgress(5000);
    expect(p.indeterminate).toBe(true);
    expect(p.startedAt).toBe(5000);
  });

  it('formats durations', () => {
    expect(formatElapsed(0)).toBe('0s');
    expect(formatElapsed(9_000)).toBe('9s');
    expect(formatElapsed(65_000)).toBe('1:05');
  });
});
