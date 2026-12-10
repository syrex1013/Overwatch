import assert from 'node:assert/strict';
import test from 'node:test';
import { analyze, analyzeLublin, galleryCandidate } from '../lib/analysis.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPZkAAAAASUVORK5CYII=', 'base64');

test('local Lublin analysis ignores coordinate stamps and GPS metadata', async () => {
  const image = { bytes: buildMinimalJpegWithGps(51.252392, 22.585128) };
  let ocrCalled = false;
  const report = await analyzeLublin(image, {
    readText: async () => {
      ocrCalled = true;
      return { engine: 'test', lines: [{ text: 'Latitude: 51.252392 Longitude: 22.585128' }] };
    },
    galleryIndex: async () => [],
    searchGalleries: async () => ({ hits: [] }),
  });
  assert.equal(ocrCalled, false);
  assert.equal(report.status, 'no-match');
});

test('local Lublin analysis abstains on lookalikes and conflicting locations', async () => {
  const hit = { source: 'mapillary', gallery: 'lublin-test', title: '1', file: 'mapillary-id-1.jpg',
    latitude: 51.25, longitude: 22.58, similarity: 0.8 };
  const strong = { ...hit, geometry: { inliers: 100, ratio: 0.75, coverage: 0.3 } };
  const report = (hits) => analyzeLublin({ bytes: png }, {
    galleryIndex: async () => ['/tmp/lublin-test.npz', '/tmp/warsaw.npz'],
    searchGalleries: async (_image, options) => {
      assert.deepEqual(options.galleries, ['/tmp/lublin-test.npz']);
      assert.equal(options.mode, 'lublin');
      return { hits };
    },
  });
  const weak = await report([hit]);
  assert.equal(weak.status, 'no-match');
  assert.equal(weak.candidates.length, 0);
  assert.equal(weak.matches[0].confidence, 'low');
  assert.equal(weak.matches[0].radius, 600);
  assert.match(weak.comparison.imageUrl, /mapillary-id-1/);
  const ranked = await report([
    { ...hit, title: '2', longitude: 22.60, similarity: 0.60 },
    hit,
    { ...hit, title: '3', longitude: 22.5801, similarity: 0.79 },
    { ...hit, title: '4', longitude: 22.62, similarity: 0.55 },
  ]);
  assert.deepEqual(ranked.matches.map(({ longitude }) => longitude), [22.58, 22.60, 22.62]);
  assert.ok(ranked.matches.every(({ radius, confidence }) => radius > 600 && confidence === 'low'));
  const accepted = await report([hit, { ...strong, similarity: 0.45 }]);
  assert.equal(accepted.status, 'verified');
  assert.equal(accepted.candidates[0].radius, 50);
  assert.equal(accepted.matches[0], accepted.candidates[0]);
  assert.equal((await report([strong, { ...strong, title: '2', longitude: 22.60 }])).status, 'no-match');
});

test('local Lublin analysis emits preliminary top matches before confirming', async () => {
  const weak = { source: 'google', gallery: 'lublin-google', title: 'abc-90', file: 'google-abc-090.jpg',
    directory: '/x/.pilot-cache/google-lublin', latitude: 51.25, longitude: 22.58, similarity: 0.6, priority: 0.6 };
  const strong = { ...weak, title: 'abc-270', file: 'google-abc-270.jpg', latitude: 51.2523, longitude: 22.5851,
    geometry: { inliers: 33, ratio: 0.31, coverage: 0.021, fundamental: 28 } };
  const calls = [];
  let preliminary = null;
  const report = await analyzeLublin({ bytes: png }, {
    galleryIndex: async () => ['/tmp/lublin-test.npz'],
    searchGalleries: async (_image, options) => {
      calls.push(options.verify ?? true);
      return { hits: options.verify === false ? [weak] : [strong] };
    },
    onPreliminary: async (value) => { preliminary = value; },
  });
  assert.deepEqual(calls, [false, true]);
  assert.equal(preliminary.status, 'searching');
  assert.equal(preliminary.matches[0].reference.imageUrl, '/gallery/google-lublin/google-abc-090.jpg');
  assert.equal(report.status, 'area');
  assert.equal(report.candidates[0].reference.imageUrl, '/gallery/google-lublin/google-abc-270.jpg');
});

test('gallery references use the photo directory basename for the URL', () => {
  const { reference } = galleryCandidate({
    source: 'google', gallery: 'lublin-google', directory: '/x/.pilot-cache/google-lublin',
    file: 'google-abc-270.jpg', title: 'abc-270', similarity: 0.4,
  }, false);
  assert.equal(reference.imageUrl, '/gallery/google-lublin/google-abc-270.jpg');
});

test('Mapillary gallery references link to the original photo, photographer and license', () => {
  const { reference } = galleryCandidate({
    source: 'mapillary', gallery: 'lublin-mapillary', file: 'mapillary-id-123.jpg',
    title: '123', author: 'photographer', license: 'CC BY-SA 4.0', similarity: 0.8,
  }, false);
  assert.equal(reference.source, 'https://www.mapillary.com/app/?pKey=123');
  assert.equal(reference.authorUrl, 'https://www.mapillary.com/app/user/photographer');
  assert.equal(reference.licenseUrl, 'https://creativecommons.org/licenses/by-sa/4.0/');
});

test('analyze returns EXIF candidate when GPS metadata is present', async (t) => {
  const gpsBytes = buildMinimalJpegWithGps(45.75504, 4.83497);
  const image = { bytes: gpsBytes, extension: 'jpg' };
  let referenceCalls = 0;
  let textCalls = 0;
  const report = await analyze(image, {
    deps: {
      findReference: async () => { referenceCalls += 1; return { status: 'no-match' }; },
      locateVision: async () => ({ model: 'test', clues: [], candidates: [], uncertainty: '' }),
      reverseGeocode: async () => ({ displayName: 'Lyon, France' }),
      nearbyReferences: async () => [],
      runVerify: async () => new Map(),
      readText: async () => { textCalls += 1; return { engine: 'stub', lines: [] }; },
      galleryIndex: async () => [],
      geocodePlace: async () => null,
    },
  });
  assert.equal(report.stages[0].stage, 'exif', 'EXIF analysis runs first');
  assert.equal(report.exif.make, 'NIK', 'EXIF camera metadata reaches the report');
  assert.equal(report.candidates[0].exif.make, 'NIK');
  assert.equal(referenceCalls, 0, 'reference matching is skipped after an EXIF GPS hit');
  assert.equal(textCalls, 0, 'OCR is skipped after an EXIF GPS hit');
  assert.equal(report.model, 'exif-gps');
  assert.equal(report.candidates.length, 1);
  assert.equal(report.candidates[0].source, 'exif');
  assert.equal(report.candidates[0].latitude, 45.75504);
  assert.equal(report.candidates[0].longitude, 4.83497);
  assert.equal(report.candidates[0].place, 'Lyon, France');
  assert.ok(report.stages.some((s) => s.stage === 'exif' && s.status === 'match'));
});

test('analyze falls through to vision when no EXIF GPS', async (t) => {
  const image = { bytes: png, extension: 'png' };
  const visionReport = {
    model: 'test-model',
    clues: ['a clue'],
    candidates: [{ place: 'Paris, France', granularity: 'city', confidence: 'medium', reason: 'reason', latitude: 48.8566, longitude: 2.3522 }],
    uncertainty: 'uncertain',
  };
  const report = await analyze(image, {
    deps: {
      findReference: async () => ({ status: 'no-match' }),
      locateVision: async () => visionReport,
      reverseGeocode: async ({ latitude }) => ({ displayName: latitude === 48.8566 ? 'Paris, Île-de-France, France' : null }),
      nearbyReferences: async () => [],
      runVerify: async () => new Map(),
      readText: async () => ({ engine: 'stub', lines: [] }),
      galleryIndex: async () => [],
      geocodePlace: async () => null,
    },
  });
  assert.equal(report.model, 'test-model');
  assert.equal(report.candidates.length, 1);
  assert.equal(report.candidates[0].place, 'Paris, France');
  assert.equal(report.candidates[0].latitude, 48.8566);
});

test('analyze short-circuits on Lublin reference match', async (t) => {
  const image = { bytes: png, extension: 'png' };
  const report = await analyze(image, {
    deps: {
      findReference: async () => ({
        status: 'match',
        match: {
          file: 'gate-b.jpg',
          inliers: 234,
          site: 0,
        },
      }),
      locateVision: async () => { throw new Error('should not be called'); },
      reverseGeocode: async () => null,
      nearbyReferences: async () => [],
      runVerify: async () => new Map(),
      readText: async () => ({ engine: 'stub', lines: [] }),
      galleryIndex: async () => { throw new Error('gallery must not run after a Lublin match'); },
      geocodePlace: async () => null,
    },
  });
  assert.deepEqual(report.stages.map((s) => s.stage), ['exif', 'stamp', 'lublin']);
  assert.equal(report.pilot.status, 'match');
  assert.equal(report.candidates[0].source, 'reference');
  assert.equal(report.candidates[0].reference.inliers, 234);
  assert.ok(report.stages.some((s) => s.stage === 'lublin' && s.status === 'match'));
});

test('analyze upgrades candidate with verified reference geometry', async (t) => {
  const image = { bytes: png, extension: 'png' };
  const visionReport = {
    model: 'test-model',
    clues: [],
    candidates: [{ place: 'Somewhere', granularity: 'city', confidence: 'medium', reason: 'r', latitude: 48.85, longitude: 2.35 }],
    uncertainty: 'u',
  };
  const ref = {
    id: 'commons:1',
    source: 'Wikimedia Commons',
    title: 'Paris landmark',
    imageUrl: 'https://upload.wikimedia.org/wikipedia/commons/x.jpg',
    pageUrl: 'https://commons.wikimedia.org/wiki/File:X.jpg',
    latitude: 48.851,
    longitude: 2.351,
    distance: 120,
    author: 'Author',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
    capturedAt: '2020',
  };
  const report = await analyze(image, {
    deps: {
      findReference: async () => ({ status: 'no-match' }),
      locateVision: async () => visionReport,
      reverseGeocode: async () => null,
      nearbyReferences: async ({ radius }) => (radius >= 250 ? [ref] : []),
      runVerify: async () => new Map([[ref.id, { inliers: 100, ratio: 0.7, matches: 120 }]]),
    },
  });
  assert.equal(report.candidates[0].source, 'reference');
  assert.equal(report.candidates[0].latitude, 48.851);
  assert.equal(report.candidates[0].reference.inliers, 100);
});

function buildMinimalJpegWithGps(lat, lon) {
  // Reuse the EXIF test helper logic by constructing via a tiny JPEG with GPS.
  // For speed, delegate to exif module's parser inverse is not available; instead
  // use a precomputed minimal JPEG produced by the exif test builder is not exported.
  // Fall back to reading a real GPS-tagged file is not available in tests, so we
  // build one inline using the same approach as test/exif.test.mjs.
  const { Buffer } = globalThis;
  // Minimal: SOI + APP1 Exif with GPS IFD + EOI. Reuse builder from exif test by eval? Instead, import helper by reading file is overkill.
  // We'll construct a very small JPEG by copying the approach: use the exif test's buildJpegWithGps via dynamic import of test file is not possible.
  // Simplest: return a buffer that parseExifGps accepts. We'll inline a compact builder.
  return buildJpeg(lat, lon);
}

function buildJpeg(lat, lon) {
  function toDms(value) {
    const deg = Math.floor(value);
    const minFloat = (value - deg) * 60;
    const min = Math.floor(minFloat);
    const sec = (minFloat - min) * 60;
    return [[deg, 1], [min, 1], [Math.round(sec * 1000), 1000]];
  }
  const latRef = lat >= 0 ? 'N' : 'S';
  const lonRef = lon >= 0 ? 'E' : 'W';
  const latDms = toDms(Math.abs(lat));
  const lonDms = toDms(Math.abs(lon));
  const rationalEntries = [{ tag: 2, values: latDms }, { tag: 4, values: lonDms }];
  const rationalChunks = [];
  const rationalOffsets = new Map();
  for (const entry of rationalEntries) {
    rationalOffsets.set(entry.tag, rationalChunks.reduce((a, b) => a + b.length, 0));
    for (const [n, d] of entry.values) {
      const buf = Buffer.alloc(8);
      buf.writeUInt32LE(n, 0);
      buf.writeUInt32LE(d, 4);
      rationalChunks.push(buf);
    }
  }
  const rationalBlob = Buffer.concat(rationalChunks);
  const gpsIfdEntries = [
    { tag: 1, type: 2, count: 2, inline: Buffer.from(latRef + '\0', 'ascii') },
    { tag: 2, type: 5, count: 3, rationalTag: 2 },
    { tag: 3, type: 2, count: 2, inline: Buffer.from(lonRef + '\0', 'ascii') },
    { tag: 4, type: 5, count: 3, rationalTag: 4 },
  ];
  const ifd0Size = 2 + 2 * 12 + 4;
  const gpsIfdSize = 2 + gpsIfdEntries.length * 12 + 4;
  const gpsIfdOffset = 8 + ifd0Size;
  const rationalBase = gpsIfdOffset + gpsIfdSize;
  const gpsIfd = Buffer.alloc(2 + gpsIfdEntries.length * 12 + 4);
  gpsIfd.writeUInt16LE(gpsIfdEntries.length, 0);
  for (let i = 0; i < gpsIfdEntries.length; i++) {
    const e = gpsIfdEntries[i];
    const base = 2 + i * 12;
    gpsIfd.writeUInt16LE(e.tag, base);
    gpsIfd.writeUInt16LE(e.type, base + 2);
    gpsIfd.writeUInt32LE(e.count, base + 4);
    if (e.type === 2) {
      for (let j = 0; j < e.inline.length; j++) gpsIfd.writeUInt8(e.inline[j], base + 8 + j);
    } else if (e.type === 5) {
      const off = rationalBase + rationalOffsets.get(e.rationalTag);
      gpsIfd.writeUInt32LE(off, base + 8);
    }
  }
  gpsIfd.writeUInt32LE(0, 2 + gpsIfdEntries.length * 12);
  const ifd0 = Buffer.alloc(2 + 2 * 12 + 4);
  ifd0.writeUInt16LE(2, 0);
  ifd0.writeUInt16LE(0x8825, 2);
  ifd0.writeUInt16LE(4, 4);
  ifd0.writeUInt32LE(1, 6);
  ifd0.writeUInt32LE(gpsIfdOffset, 10);
  // Make tag (271), ASCII "NIK\0" inline in the 4-byte value field.
  ifd0.writeUInt16LE(271, 14);
  ifd0.writeUInt16LE(2, 16);
  ifd0.writeUInt32LE(4, 18);
  ifd0.write('NIK\0', 22, 'ascii');
  ifd0.writeUInt32LE(0, 26);
  const tiff = Buffer.alloc(8);
  tiff.write('II', 0, 'ascii');
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  const tiffBuffer = Buffer.concat([tiff, ifd0, gpsIfd, rationalBlob]);
  const exifHeader = Buffer.from('Exif\0\0', 'ascii');
  const app1Payload = Buffer.concat([exifHeader, tiffBuffer]);
  const segmentLength = app1Payload.length + 2;
  const marker = Buffer.alloc(4);
  marker[0] = 0xff; marker[1] = 0xe1;
  marker.writeUInt16BE(segmentLength, 2);
  const soi = Buffer.from([0xff, 0xd8]);
  const eoi = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([soi, marker, app1Payload, eoi]);
}

test('analyze reads printed GPS coordinates before calling the vision model', async (t) => {
  const image = { bytes: png, extension: 'png' };
  let visionCalls = 0;
  let referenceCalls = 0;
  const report = await analyze(image, {
    deps: {
      findReference: async () => { referenceCalls += 1; return { status: 'no-match' }; },
      readText: async () => ({
        engine: 'stub',
        lines: [
          { text: 'Latitude: 51.252392', confidence: 1 },
          { text: 'Longitude: 22.585128', confidence: 1 },
          { text: 'Accuracy: 8.62 m', confidence: 1 },
          { text: 'Kacsmenon', confidence: 0.3 },
        ],
      }),
      galleryIndex: async () => [],
      geocodePlace: async () => null,
      locateVision: async () => { visionCalls += 1; return { model: 'test', clues: [], candidates: [], uncertainty: '' }; },
      reverseGeocode: async () => ({ displayName: 'Wołyńska, Lublin, Polska' }),
      nearbyReferences: async () => [],
      runVerify: async () => new Map(),
    },
  });
  assert.equal(visionCalls, 0);
  assert.equal(referenceCalls, 0, 'text analysis runs before reference matching');
  assert.deepEqual(report.stages.map((s) => s.stage), ['exif', 'stamp']);
  assert.equal(report.model, 'image-text');
  assert.equal(report.candidates.length, 1);
  const [candidate] = report.candidates;
  assert.equal(candidate.source, 'stamp');
  assert.equal(candidate.latitude, 51.252392);
  assert.equal(candidate.longitude, 22.585128);
  assert.equal(candidate.radius, 9);
  assert.equal(candidate.place, 'Wołyńska, Lublin, Polska');
  assert.ok(candidate.mapUrl.includes('51.252392%2C22.585128'));
  assert.ok(!report.clues.includes('Kacsmenon'), 'low-confidence OCR noise stays out of the clue list');
  assert.ok(report.stages.some((s) => s.stage === 'stamp' && s.status === 'match'));
});

test('analyze passes recognised text to the vision model as a hint', async (t) => {
  const image = { bytes: png, extension: 'png' };
  let hints = null;
  const report = await analyze(image, {
    deps: {
      findReference: async () => ({ status: 'no-match' }),
      readText: async () => ({ engine: 'stub', lines: [{ text: 'Ulica Krakowskie Przedmieście', confidence: 0.9 }] }),
      galleryIndex: async () => [],
      geocodePlace: async () => null,
      locateVision: async (image, model, options) => {
        hints = options?.hints;
        return { model: 'test', clues: [], candidates: [], uncertainty: '' };
      },
      reverseGeocode: async () => ({ displayName: null }),
      nearbyReferences: async () => [],
      runVerify: async () => new Map(),
    },
  });
  assert.equal(hints, 'Ulica Krakowskie Przedmieście');
  assert.equal(report.candidates.length, 0);
  assert.ok(report.stages.some((s) => s.stage === 'stamp' && s.status === 'absent'));
});

test('analyze downgrades a coordinate that reverse geocoding cannot place', async (t) => {
  const image = { bytes: png, extension: 'png' };
  const report = await analyze(image, {
    deps: {
      findReference: async () => ({ status: 'no-match' }),
      readText: async () => ({ engine: 'stub', lines: [] }),
      galleryIndex: async () => [],
      geocodePlace: async () => null,
      locateVision: async () => ({
        model: 'test',
        clues: ['mown verge'],
        candidates: [{ place: null, granularity: 'region', confidence: 'high', reason: 'r', latitude: 45.0, longitude: -30.0, radius: 900 }],
        uncertainty: 'u',
      }),
      reverseGeocode: async () => null,
      nearbyReferences: async () => [],
      runVerify: async () => new Map(),
    },
  });
  assert.equal(report.candidates[0].confidence, 'medium');
  assert.equal(report.candidates[0].latitude, 45.0);
  assert.ok(report.stages.some((s) => s.stage === 'plausibility' && s.status === 'unconfirmed'));
});

test('analyze reports which free model answered after a fallback', async (t) => {
  const image = { bytes: png, extension: 'png' };
  const report = await analyze(image, {
    deps: {
      findReference: async () => ({ status: 'no-match' }),
      readText: async () => ({ engine: 'stub', lines: [] }),
      galleryIndex: async () => [],
      geocodePlace: async () => null,
      locateVision: async () => ({
        model: 'openrouter/nvidia/nemotron-3.5-super-vl:free',
        clues: [],
        candidates: [],
        uncertainty: 'u',
        attempts: [
          { model: 'xkiro/qwen/qwen3-vl-plus:free', status: 'error', error: '429 quota' },
          { model: 'openrouter/nvidia/nemotron-3.5-super-vl:free', status: 'ok' },
        ],
      }),
      reverseGeocode: async () => null,
      nearbyReferences: async () => [],
      runVerify: async () => new Map(),
    },
  });
  assert.equal(report.model, 'openrouter/nvidia/nemotron-3.5-super-vl:free');
  const stage = report.stages.find((s) => s.stage === 'models');
  assert.equal(stage.status, 'fallback');
  assert.equal(stage.tried.length, 2);
});

test('analyze short-circuits on a geometrically verified gallery match', async (t) => {
  const image = { bytes: png, extension: 'png' };
  let visionCalls = 0;
  const report = await analyze(image, {
    deps: {
      findReference: async () => ({ status: 'no-match' }),
      readText: async () => ({ engine: 'stub', lines: [] }),
      galleryIndex: async () => ['/tmp/lublin.npz'],
      searchGalleries: async () => ({
        galleries: [{ path: '/tmp/lublin.npz', city: 'lublin' }],
        hits: [{
          gallery: 'lublin',
          file: 'commons-0016.jpg',
          latitude: 51.247523,
          longitude: 22.566314,
          source: 'Wikimedia Commons',
          title: 'Brama Krakowska',
          license: 'CC BY-SA 4.0',
          similarity: 0.81,
          geometry: { inliers: 212, ratio: 0.74 },
        }],
      }),
      locateVision: async () => { visionCalls += 1; return { model: 'test', clues: [], candidates: [], uncertainty: '' }; },
      reverseGeocode: async () => ({ displayName: 'Brama Krakowska, Lublin, Polska' }),
      nearbyReferences: async () => [],
      runVerify: async () => new Map(),
    },
  });
  assert.equal(visionCalls, 0, 'a verified gallery photo settles the location');
  assert.equal(report.model, 'city-gallery');
  assert.equal(report.candidates.length, 1);
  const [candidate] = report.candidates;
  assert.equal(candidate.source, 'gallery');
  assert.equal(candidate.confidence, 'high');
  assert.equal(candidate.radius, 60);
  assert.equal(candidate.place, 'Brama Krakowska, Lublin, Polska');
  assert.equal(candidate.reference.imageUrl, '/gallery/lublin/commons-0016.jpg');
  assert.equal(candidate.reference.inliers, 212);
  assert.ok(report.stages.some((s) => s.stage === 'gallery' && s.status === 'match' && s.inliers === 212));
});

test('analyze verified gallery match carries top-3 display matches', async (t) => {
  const hit = (n, latitude, longitude, similarity) => ({
    gallery: 'lublin', file: `f${n}.jpg`, latitude, longitude,
    source: 'Wikimedia Commons', title: `T${n}`, license: 'CC BY-SA 4.0',
    similarity, priority: similarity,
    ...(n === 1 ? { geometry: { inliers: 212, ratio: 0.74 } } : {}),
  });
  const hits = [hit(1, 51.2475, 22.5663, 0.81), hit(2, 51.30, 22.60, 0.7), hit(3, 51.20, 22.50, 0.6), hit(4, 51.26, 22.57, 0.55)];
  const report = await analyze({ bytes: png, extension: 'png' }, {
    deps: {
      findReference: async () => ({ status: 'no-match' }),
      readText: async () => ({ engine: 'stub', lines: [] }),
      galleryIndex: async () => ['/tmp/lublin.npz'],
      searchGalleries: async () => ({ galleries: [], hits }),
      locateVision: async () => { throw new Error('vision must not run'); },
      reverseGeocode: async () => null,
      nearbyReferences: async () => [],
      runVerify: async () => new Map(),
    },
  });
  assert.equal(report.matches.length, 3);
  assert.equal(report.matches[0], report.candidates[0]);
  assert.equal(report.matches[1].confidence, 'low');
  assert.equal(report.matches[2].reference.imageUrl, '/gallery/lublin/f3.jpg');
});

test('analyze keeps a weak gallery hit when the vision model is unavailable', async (t) => {
  const image = { bytes: png, extension: 'png' };
  const report = await analyze(image, {
    deps: {
      findReference: async () => ({ status: 'no-match' }),
      readText: async () => ({ engine: 'stub', lines: [] }),
      galleryIndex: async () => ['/tmp/lublin.npz'],
      searchGalleries: async () => ({
        galleries: [{ path: '/tmp/lublin.npz', city: 'lublin' }],
        hits: [{
          gallery: 'lublin',
          file: 'panoramax-0004.jpg',
          latitude: 51.248,
          longitude: 22.567,
          source: 'Panoramax',
          title: 'lublin',
          license: 'etalab-2.0',
          similarity: 0.44,
          geometry: null,
        }],
      }),
      locateVision: async () => { throw new Error('429 free-model token quota'); },
      reverseGeocode: async () => ({ displayName: null }),
      nearbyReferences: async () => [],
      runVerify: async () => new Map(),
    },
  });
  assert.equal(report.candidates.length, 1);
  assert.equal(report.candidates[0].source, 'gallery');
  assert.equal(report.candidates[0].confidence, 'medium');
  assert.equal(report.candidates[0].radius, 600);
  assert.match(report.uncertainty, /not confirmed/);
  assert.ok(report.stages.some((s) => s.stage === 'gallery' && s.status === 'weak'));
});

test('analyze geocodes a named place when the model gives no coordinates', async () => {
  const { analyze } = await import('../lib/analysis.mjs');
  const image = { bytes: png, extension: 'png' };
  const report = await analyze(image, { deps: {
    findReference: async () => ({ status: 'no-match' }),
    locateVision: async () => ({
      model: 'openrouter/nvidia/nemotron-3.5-super-vl:free',
      clues: ['interlocking paving'],
      candidates: [{
        place: 'Lublin, Poland',
        granularity: 'city',
        confidence: 'low',
        latitude: null,
        longitude: null,
        radius: null,
        mapUrl: null,
        reason: 'A quick first read named Lublin, Poland.',
      }],
      uncertainty: 'Only a first-pass read supported this place.',
    }),
    reverseGeocode: async () => null,
    geocodePlace: async () => ({ displayName: 'Lublin, Polska', latitude: 51.2465, longitude: 22.5684 }),
    nearbyReferences: async () => [],
    runVerify: async () => [],
    readText: async () => ({ engine: 'stub', lines: [] }),
    galleryIndex: async () => [],
  } });
  assert.equal(report.candidates.length, 1);
  const [candidate] = report.candidates;
  assert.equal(candidate.latitude, 51.2465);
  assert.equal(candidate.longitude, 22.5684);
  assert.equal(candidate.radius, 6000);
  assert.match(candidate.mapUrl, /51\.2465/);
  const stage = report.stages.find((entry) => entry.stage === 'geocode');
  assert.equal(stage.status, 'match');
  assert.equal(stage.place, 'Lublin, Polska');
});

function clusterHits(similarities, centre = [51.2518, 22.5857]) {
  return similarities.map((similarity, index) => ({
    gallery: 'lublin',
    directory: '.pilot-cache/cities/lublin',
    file: `mapillary-000${index}.jpg`,
    source: 'mapillary',
    title: String(index),
    license: 'CC BY-SA',
    latitude: centre[0] + index * 0.00005,
    longitude: centre[1] + index * 0.00002,
    similarity,
    geometry: null,
  }));
}

test('analyze uses a tight gallery cluster when no photo verifies', async () => {
  const { analyze } = await import('../lib/analysis.mjs');
  const image = { bytes: png, extension: 'png' };
  const report = await analyze(image, { deps: {
    findReference: async () => ({ status: 'no-match' }),
    locateVision: async () => ({
      model: 'test',
      clues: [],
      candidates: [{ place: 'Germany', granularity: 'country', confidence: 'medium', latitude: 51.1657, longitude: 10.4515, radius: 200000, mapUrl: null, reason: 'bins' }],
      uncertainty: 'country only',
    }),
    reverseGeocode: async () => null,
    geocodePlace: async () => null,
    nearbyReferences: async () => [],
    runVerify: async () => new Map(),
    readText: async () => ({ engine: 'stub', lines: [] }),
    galleryIndex: async () => ['.pilot-cache/cities/lublin.npz'],
    searchGalleries: async () => ({ galleries: [], hits: clusterHits([0.271, 0.27, 0.262, 0.251, 0.247, 0.24]) }),
  } });
  const stage = report.stages.find((entry) => entry.stage === 'gallery');
  assert.equal(stage.status, 'cluster');
  assert.equal(stage.members, 6);
  assert.equal(report.candidates[0].source, 'gallery');
  assert.equal(report.candidates[0].confidence, 'low');
  assert.equal(report.candidates[0].radius, 250);
  assert.ok(Math.abs(report.candidates[0].latitude - 51.2518) < 0.01);
  // The country-level model guess stays, but behind the local evidence.
  assert.equal(report.candidates[1].place, 'Germany');
  assert.ok(report.stages.some((entry) => entry.stage === 'arbitrate' && entry.status === 'gallery-first'));
});

test('analyze ignores scattered gallery hits and leaves the model answer alone', async () => {
  const { analyze } = await import('../lib/analysis.mjs');
  const image = { bytes: png, extension: 'png' };
  const scattered = clusterHits([0.271, 0.24, 0.19, 0.14, 0.12, 0.08]).map((hit, index) => ({
    ...hit,
    latitude: 51.2518 + index * 0.02,
    longitude: 22.5857 + index * 0.02,
  }));
  const report = await analyze(image, { deps: {
    findReference: async () => ({ status: 'no-match' }),
    locateVision: async () => ({
      model: 'test',
      clues: [],
      candidates: [{ place: 'Berlin, Germany', granularity: 'city', confidence: 'medium', latitude: 52.52, longitude: 13.405, radius: 5000, mapUrl: null, reason: 'bins' }],
      uncertainty: 'city guess',
    }),
    reverseGeocode: async () => null,
    geocodePlace: async () => null,
    nearbyReferences: async () => [],
    runVerify: async () => new Map(),
    readText: async () => ({ engine: 'stub', lines: [] }),
    galleryIndex: async () => ['.pilot-cache/cities/lublin.npz'],
    searchGalleries: async () => ({ galleries: [], hits: scattered }),
  } });
  assert.equal(report.stages.find((entry) => entry.stage === 'gallery').status, 'no-match');
  assert.equal(report.candidates[0].place, 'Berlin, Germany');
  assert.ok(!report.stages.some((entry) => entry.stage === 'arbitrate'));
});
