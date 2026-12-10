import assert from 'node:assert/strict';
import test from 'node:test';
import {
  collectEvidence,
  detectDuplicates,
  detectContradictions,
  fuseCandidates,
} from '../lib/evidence.mjs';

test('collectEvidence normalizes and rejects bad records', () => {
  const list = collectEvidence([
    { id: 'a', kind: 'exif', source: 'file', weight: 2, latitude: 51.25, longitude: 22.57, summary: 'GPS' },
    { kind: 'ocr', source: 'tesseract', similarity: 0.5 },
  ]);
  assert.equal(list[0].id, 'a');
  assert.equal(list[1].id, 'evidence-1');
  assert.equal(list[1].weight, 1);
  assert.throws(() => collectEvidence([{ kind: 'x' }]), TypeError);
  assert.throws(() => collectEvidence([{ kind: 'x', source: 'y', latitude: 99, longitude: 0 }]), TypeError);
});

test('detectDuplicates keeps max weight and tags duplicateOf', () => {
  const { unique, duplicates } = detectDuplicates([
    { id: 'keep', kind: 'gallery', source: 'lublin', weight: 0.9, latitude: 51.2465, longitude: 22.5684, similarity: 0.8 },
    { id: 'dup', kind: 'gallery', source: 'lublin', weight: 0.4, latitude: 51.24651, longitude: 22.56841, similarity: 0.805 },
    { id: 'other', kind: 'exif', source: 'file', weight: 1, latitude: 51.25, longitude: 22.57 },
  ]);
  assert.equal(unique.length, 2);
  assert.equal(unique.find((item) => item.kind === 'gallery').id, 'keep');
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].id, 'dup');
  assert.equal(duplicates[0].duplicateOf, 'keep');
});

test('detectContradictions lists pairs farther than 500 km with weight > 0', () => {
  const pairs = detectContradictions([
    { id: 'pl', kind: 'vision', source: 'omp', weight: 1, latitude: 51.25, longitude: 22.57 },
    { id: 'de', kind: 'vision', source: 'omp', weight: 1, latitude: 52.52, longitude: 13.405 },
    { id: 'near', kind: 'gallery', source: 'lublin', weight: 1, latitude: 51.24, longitude: 22.56 },
    { id: 'zero', kind: 'noise', source: 'x', weight: 0, latitude: 0, longitude: 0 },
  ]);
  // Berlin contradicts both Lublin pins; local pair stays under 500 km.
  assert.equal(pairs.length, 2);
  const ids = pairs.map((pair) => [pair.left, pair.right].sort().join('-')).sort();
  assert.deepEqual(ids, ['de-near', 'de-pl']);
  assert.ok(pairs.every((pair) => pair.distanceMeters > 500_000));
});

test('fuseCandidates reranks with evidenceIds traceability and separate similarity', () => {
  const evidences = [
    { id: 'e1', kind: 'gallery', source: 'lublin', weight: 2, latitude: 51.2465, longitude: 22.5684, similarity: 0.9 },
    { id: 'e2', kind: 'exif', source: 'file', weight: 1, latitude: 51.2466, longitude: 22.5685 },
    { id: 'e3', kind: 'vision', source: 'omp', weight: 1, latitude: 52.52, longitude: 13.405 },
  ];
  const candidates = [
    { place: 'Berlin', latitude: 52.52, longitude: 13.405, similarity: 0.95, radiusMeters: 1000, evidenceIds: ['e3'] },
    { place: 'Lublin', latitude: 51.2465, longitude: 22.5684, similarity: 0.8, radiusMeters: 500, evidenceIds: ['e1', 'e2'] },
  ];
  const fused = fuseCandidates(candidates, evidences);
  assert.equal(fused[0].place, 'Lublin');
  assert.deepEqual(fused[0].evidenceIds, ['e1', 'e2']);
  assert.equal(fused[0].similarityScore, 0.8);
  assert.notEqual(fused[0].similarityScore, fused[0].confidence);
  assert.ok(fused[0].uncertainty >= 0);
  assert.ok(fused[0].score >= fused[1].score);
});
