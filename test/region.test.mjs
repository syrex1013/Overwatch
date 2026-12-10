import assert from 'node:assert/strict';
import test from 'node:test';
import {
  encode,
  decode,
  bounds,
  neighbors,
  parent,
  children,
  center,
} from '../lib/geo-index.mjs';
import { calibrate, calibrateSimilarity, findRegion } from '../lib/region.mjs';

test('geohash roundtrip, bounds center, neighbors, hierarchy', () => {
  const hash = encode(51.2465, 22.5684, 7);
  assert.equal(hash.length, 7);
  const point = decode(hash);
  assert.ok(Math.abs(point.latitude - 51.2465) < 0.01);
  assert.ok(Math.abs(point.longitude - 22.5684) < 0.01);
  assert.deepEqual(center(hash), point);

  const box = bounds(hash);
  assert.ok(box.south < point.latitude && point.latitude < box.north);
  assert.ok(box.west < point.longitude && point.longitude < box.east);

  const around = neighbors(hash);
  assert.equal(Object.keys(around).length, 8);
  assert.notEqual(around.n, hash);
  assert.equal(decode(around.n).latitude > point.latitude, true);

  assert.equal(parent(hash), hash.slice(0, -1));
  const kids = children(hash.slice(0, 6));
  assert.equal(kids.length, 32);
  assert.ok(kids.includes(hash));

  assert.throws(() => encode(91, 0, 5), TypeError);
  assert.throws(() => encode(0, 0, 0), RangeError);
  assert.throws(() => neighbors('!'), TypeError);
  assert.throws(() => parent('u'), RangeError);
  assert.throws(() => children('u'.repeat(12)), RangeError);
});

test('findRegion returns top-10 clusters with centroid, radius, calibration separation', () => {
  const lublin = [
    { latitude: 51.2465, longitude: 22.5684, similarity: 0.91, place: 'Krakowskie', city: 'Lublin', country: 'Poland', source: 'gallery' },
    { latitude: 51.2470, longitude: 22.5690, similarity: 0.88, place: 'Krakowskie', city: 'Lublin', country: 'Poland', source: 'gallery' },
    { latitude: 51.2460, longitude: 22.5675, similarity: 0.85, place: 'Litewski', city: 'Lublin', country: 'Poland', source: 'gallery' },
  ];
  const warsaw = [
    { latitude: 52.2297, longitude: 21.0122, similarity: 0.72, place: 'Palace', city: 'Warsaw', country: 'Poland', source: 'gallery' },
    { latitude: 52.2300, longitude: 21.0130, similarity: 0.70, city: 'Warsaw', country: 'Poland', source: 'gallery' },
  ];
  const berlin = [
    { latitude: 52.52, longitude: 13.405, similarity: 0.75, city: 'Berlin', country: 'Germany', source: 'gallery' },
  ];
  // pad extra distant weak hits so clustering has more than one cell
  const noise = Array.from({ length: 12 }, (_, index) => ({
    latitude: 40 + index * 0.5,
    longitude: -74 + index * 0.3,
    similarity: 0.2 + index * 0.01,
    city: 'Noise',
    country: 'USA',
    source: 'gallery',
  }));

  const candidates = findRegion([...lublin, ...warsaw, ...berlin, ...noise], { precision: 4 });
  assert.ok(candidates.length <= 10);
  assert.ok(candidates.length >= 3);
  assert.equal(candidates[0].city, 'Lublin');
  assert.equal(candidates[0].country, 'Poland');
  assert.equal(candidates[0].hitCount, 3);
  assert.ok(candidates[0].latitude > 51.24 && candidates[0].latitude < 51.25);
  assert.equal(typeof candidates[0].similarity.max, 'number');
  assert.equal(typeof candidates[0].similarity.mean, 'number');
  assert.notEqual(candidates[0].similarity.max, candidates[0].calibratedProbability);
  assert.ok(candidates[0].calibratedProbability > 0 && candidates[0].calibratedProbability < 1);
  assert.match(candidates[0].confidence, /^(high|medium|low)$/);
  assert.ok(candidates[0].radiusMeters >= 250);
  assert.ok(candidates[0].cell.length === 4);
  assert.ok(Array.isArray(candidates[0].supportingEvidence));
  assert.equal(candidates[0].supportingEvidence.length, 3);
});

test('findRegion marks contradictory high-similarity hits outside the top cluster', () => {
  const hits = [
    { latitude: 51.2465, longitude: 22.5684, similarity: 0.9, city: 'Lublin', country: 'Poland' },
    { latitude: 51.2470, longitude: 22.5690, similarity: 0.88, city: 'Lublin', country: 'Poland' },
    { latitude: 52.52, longitude: 13.405, similarity: 0.86, city: 'Berlin', country: 'Germany' },
  ];
  const [top] = findRegion(hits, { precision: 4 });
  assert.equal(top.city, 'Lublin');
  assert.equal(top.contradictoryEvidence.length, 1);
  assert.equal(top.contradictoryEvidence[0].city, 'Berlin');
});

test('findRegion empty / invalid input and verified radius floor', () => {
  assert.deepEqual(findRegion([]), []);
  assert.deepEqual(findRegion(null), []);
  assert.deepEqual(findRegion([{ latitude: 999, longitude: 0, similarity: 1 }]), []);

  const verified = findRegion([
    { latitude: 51.2465, longitude: 22.5684, similarity: 0.99, verified: true, source: 'reference' },
    { latitude: 51.2465001, longitude: 22.5684001, similarity: 0.98, verified: true, source: 'reference' },
  ], { precision: 7 });
  assert.equal(verified.length, 1);
  assert.ok(verified[0].radiusMeters >= 50);
  assert.ok(verified[0].radiusMeters < 250 || verified[0].radiusMeters >= 50);
});

test('calibrate / calibrateSimilarity logistic stays off the raw cosine', () => {
  const p = calibrateSimilarity({ topSimilarity: 0.9, nearTopCount: 3, spreadMeters: 100 });
  assert.ok(p > 0.5 && p < 1);
  assert.notEqual(p, 0.9);
  // near-top floor is 0.95*0.9 = 0.855, so 0.85 drops out → count 2
  const fromList = calibrate([0.9, 0.88, 0.85], 100);
  assert.equal(fromList, calibrateSimilarity({
    topSimilarity: 0.9,
    nearTopCount: 2,
    spreadMeters: 100,
  }));
  assert.ok(calibrate([]) < 0.5);
});
