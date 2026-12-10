import { describe, expect, it } from 'vitest';
import { buildTrace } from './buildTrace';

describe('buildTrace', () => {
  it('returns empty array for null report', () => {
    expect(buildTrace(null)).toEqual([]);
  });

  it('builds pipeline, clues, candidate, and uncertainty entries', () => {
    const entries = buildTrace({
      model: 'cosplace-resnet18-lightglue',
      clues: ['234 features aligned'],
      candidates: [{ place: 'Cracow Gate, Lublin', confidence: 'high', latitude: 51.2475, longitude: 22.5663, radius: 120 }],
      uncertainty: 'Landmark pin only.',
    });
    expect(entries.map((e) => e.phase)).toEqual(['PIPELINE', 'SIGNALS', 'RANK #1', 'ASSESSMENT']);
  });
});
