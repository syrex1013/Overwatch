import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateGeolocation,
  evaluateRetrieval,
  evaluateAuthenticity,
} from '../lib/benchmark.mjs';
import { haversine } from '../lib/geo.mjs';

test('evaluateGeolocation hand-computed rates and missing-coord failures', () => {
  const truth = { latitude: 51.2465, longitude: 22.5684, country: 'Poland', city: 'Lublin' };
  const close = { latitude: 51.2470, longitude: 22.5690, country: 'Poland', city: 'Lublin' };
  const far = { latitude: 52.52, longitude: 13.405, country: 'Germany', city: 'Berlin' };
  const closeKm = haversine(close, truth) / 1000;
  const farKm = haversine(far, truth) / 1000;
  assert.ok(closeKm < 1);
  assert.ok(farKm > 10);

  const metrics = evaluateGeolocation([
    { predicted: close, truth },
    { predicted: far, truth },
    { predicted: null, truth },
    { predicted: { latitude: 51.25, longitude: 22.57, country: 'Poland', city: 'Lublin' }, truth },
  ]);

  assert.equal(metrics.count, 4);
  // three finite errors: close, far, ~0.5 km pin; one missing
  const expectedMean = (closeKm + farKm + haversine({ latitude: 51.25, longitude: 22.57 }, truth) / 1000) / 3;
  assert.ok(Math.abs(metrics.meanErrorKm - expectedMean) < 1e-9);
  assert.equal(metrics.within1km, 2 / 4);
  assert.equal(metrics.within10km, 2 / 4);
  assert.equal(metrics.countryAccuracy, 2 / 4);
  assert.equal(metrics.cityAccuracy, 2 / 4);
  assert.equal(metrics.top1, 2 / 4);

  const empty = evaluateGeolocation([]);
  assert.equal(empty.count, 0);
  assert.equal(empty.meanErrorKm, null);
  assert.equal(empty.countryAccuracy, null);
});

test('evaluateRetrieval recall@k and MRR', () => {
  // ranks of first relevant: 1, 3, miss, 10
  const metrics = evaluateRetrieval([1, 3, null, 10]);
  assert.equal(metrics.recallAt1, 1 / 4);
  assert.equal(metrics.recallAt5, 2 / 4);
  assert.equal(metrics.recallAt10, 3 / 4);
  assert.equal(metrics.mrr, (1 + 1 / 3 + 0 + 1 / 10) / 4);
  assert.equal(evaluateRetrieval([]).mrr, null);
});

test('evaluateAuthenticity precision/recall/fpr/fnr and zero-denominator nulls', () => {
  // tp=2, fp=1, tn=1, fn=0
  const metrics = evaluateAuthenticity([
    { label: true, predicted: true },
    { label: 1, predicted: 1 },
    { label: false, predicted: true },
    { label: false, predicted: false },
  ]);
  assert.equal(metrics.precision, 2 / 3);
  assert.equal(metrics.recall, 1);
  assert.equal(metrics.fpr, 1 / 2);
  assert.equal(metrics.fnr, 0);

  // all predicted negative, no positives labelled → recall denom 0? label all false
  const nonePositive = evaluateAuthenticity([
    { label: false, predicted: false },
    { label: false, predicted: false },
  ]);
  assert.equal(nonePositive.precision, null); // tp+fp = 0
  assert.equal(nonePositive.recall, null); // tp+fn = 0
  assert.equal(nonePositive.fnr, null);
  assert.equal(nonePositive.fpr, 0);

  // all predicted positive, no negatives → fpr denom 0
  const noneNegative = evaluateAuthenticity([
    { label: true, predicted: true },
    { label: true, predicted: true },
  ]);
  assert.equal(noneNegative.fpr, null);
  assert.equal(noneNegative.precision, 1);
  assert.equal(noneNegative.recall, 1);
  assert.equal(noneNegative.fnr, 0);
});
