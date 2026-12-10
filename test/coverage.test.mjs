import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { aggregateGrid, buildCoverage, parseRoadCoverageHeader, summarizeRecords } from '../lib/coverage.mjs';
import { coverageScale } from '../web/coverage-map.js';
import { createWorkspace } from '../web.mjs';

test('parses the road coverage summary from a GeoJSON prefix', () => {
  const head = '{"type":"FeatureCollection","coverage":{"segments":10,"camera_proximity_gaps":3,"total_m":10000,"without_camera_m":2500},"features":[]}';
  assert.deepEqual(parseRoadCoverageHeader(head), {
    segments: 10, gaps: 3, totalM: 10000, withoutM: 2500, coveredM: 7500, coveredPct: 75,
  });
  assert.equal(parseRoadCoverageHeader('{"features":[]}'), null);
  assert.equal(parseRoadCoverageHeader('garbage'), null);
});

test('summarizes catalog records and deduplicates union points', () => {
  const seen = new Set();
  const points = [];
  const records = [
    { source: 'mapillary', title: 'a', license: 'CC BY-SA 4.0', latitude: 51, longitude: 22, captured_at: 1000 },
    { source: 'mapillary', title: 'a', license: 'CC BY-SA 4.0', latitude: 51, longitude: 22, captured_at: 2000 },
    { source: 'panoramax', title: 'b', license: 'ODbL', latitude: 52, longitude: 23 },
    { source: 'panoramax', title: 'c', license: 'ODbL' },
  ];
  const summary = summarizeRecords(records, seen, points);
  assert.equal(summary.records, 4);
  assert.deepEqual(summary.sources, { mapillary: 2, panoramax: 2 });
  assert.deepEqual(summary.bbox, { west: 22, south: 51, east: 23, north: 52 });
  assert.equal(summary.capturedFrom, 1000);
  assert.equal(summary.capturedTo, 2000);
  assert.equal(points.length, 2);
});

test('buckets points into a bounded grid and projects bounds', () => {
  const points = [
    { latitude: 0, longitude: 0 },
    { latitude: 0.01, longitude: 0.01 },
    { latitude: 1, longitude: 1 },
  ];
  const grid = aggregateGrid(points, 10);
  assert.equal(grid.bounds.east, 1);
  assert.ok(grid.cells.length <= 5);
  assert.equal(grid.cells.reduce((sum, cell) => sum + cell.count, 0), 3);
  assert.equal(aggregateGrid([]), null);

  const scale = coverageScale({ west: 0, south: 0, east: 10, north: 10 }, 400, 200);
  assert.ok(scale.x(0) < scale.x(10));
  assert.ok(scale.y(10) < scale.y(0));
  assert.ok(scale.x(5) > 0 && scale.x(5) < 400);
});

test('builds coverage from fixture datasets, with staged and missing pieces handled', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'imageosint-coverage-'));
  t.after(async () => {
    const { rm } = await import('node:fs/promises');
    await rm(base, { recursive: true, force: true });
  });
  const pilotDir = join(base, 'pilot');
  const citiesDir = join(base, 'cities');
  await mkdir(join(citiesDir, 'staging'), { recursive: true });
  await mkdir(join(citiesDir, 'lublin-test'), { recursive: true });
  await mkdir(pilotDir, { recursive: true });
  await writeFile(join(pilotDir, 'references.json'), JSON.stringify({
    sites: { gate: { name: 'Gate', coordinates: [51.24, 22.56] } },
    images: [
      { file: 'gate-a.jpg', site: 'gate', license: 'CC BY-SA 4.0' },
      { file: 'gate-b.jpg', site: 'gate', license: 'CC0' },
    ],
  }));
  await writeFile(join(pilotDir, 'queries.json'), JSON.stringify({
    images: [
      { file: 'gate-c.jpg', site: 'gate' },
      { file: 'outside.jpg', site: null },
    ],
  }));
  await writeFile(join(citiesDir, 'lublin-test.npz'), 'fake');
  await writeFile(join(citiesDir, 'staging', 'lublin-staged.npz'), 'fake');
  await writeFile(join(citiesDir, 'lublin-test'), 'placeholder').catch(() => {});
  await writeFile(join(citiesDir, 'lublin-test', 'photo.jpg'), '');
  await writeFile(join(citiesDir, 'lublin-test.mapillary.jsonl'), [
    JSON.stringify({ source: 'mapillary', title: '1', license: 'CC BY-SA 4.0', latitude: 51.2, longitude: 22.5 }),
    JSON.stringify({ source: 'mapillary', title: '2', license: 'CC BY-SA 4.0', latitude: 51.3, longitude: 22.6 }),
    'not json',
    '',
  ].join('\n'));
  const roadCoveragePath = join(base, 'coverage.geojson');
  await writeFile(roadCoveragePath,
    '{"coverage":{"segments":4,"camera_proximity_gaps":1,"total_m":4000,"without_camera_m":1000},"features":[]}');

  const indexedPath = join(citiesDir, 'lublin-test.npz');
  const stagedPath = join(citiesDir, 'staging', 'lublin-staged.npz');
  const coverage = await buildCoverage({
    pilotDir,
    citiesDir,
    roadCoveragePath,
    indexedInfo: {
      [indexedPath]: { indexed: 42, sources: { mapillary: 42 }, bbox: { west: 22.5, south: 51.2, east: 22.6, north: 51.3 }, city: 'Lublin' },
      [stagedPath]: { indexed: 7 },
    },
  });

  assert.equal(coverage.summary.landmarkReferencePhotos, 2);
  assert.equal(coverage.summary.landmarkQueryPhotos, 1);
  assert.equal(coverage.summary.benchmarkNegatives, 1);
  assert.equal(coverage.summary.indexedPhotos, 42);
  assert.equal(coverage.summary.stagedPhotos, 7);
  assert.equal(coverage.summary.catalogRecords, 2);
  assert.equal(coverage.summary.roadCoveredPct, 75);
  assert.equal(coverage.roads.generatedAt != null, true);
  const active = coverage.galleries.find((gallery) => gallery.slug === 'lublin-test');
  const staged = coverage.galleries.find((gallery) => gallery.slug === 'lublin-staged');
  assert.equal(active.status, 'active');
  assert.equal(active.indexed, 42);
  assert.equal(active.catalog.records, 2);
  assert.equal(active.thumbnailFiles, 1);
  assert.equal(staged.status, 'staging');
  assert.equal(staged.thumbnailFiles, null);
  assert.ok(coverage.map.cells.length > 0);
  assert.equal(coverage.landmarks[0].name, 'Gate');
});

test('serves the coverage tab assets and endpoint, and fails honestly on error', async (t) => {
  const payload = { summary: { indexedPhotos: 3 }, galleries: [], landmarks: [], roads: null, map: null };
  let calls = 0;
  const server = createWorkspace(
    async () => { throw new Error('unused'); },
    async () => { throw new Error('unused'); },
    async () => {
      calls++;
      if (calls > 1) throw new Error('disk gone');
      return payload;
    },
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;

  const page = await (await fetch(url)).text();
  assert.match(page, /Image geolocation/);
  assert.ok(page.includes('id="root"') || page.includes('id="tab-coverage"'));

  for (const asset of ['/coverage.js', '/coverage-map.js']) {
    const response = await fetch(url + asset);
    assert.equal(response.status, 200, asset);
    assert.match(response.headers.get('Content-Type'), /javascript/);
    await response.arrayBuffer();
  }

  const coverage = await fetch(`${url}/api/coverage`);
  assert.equal(coverage.status, 200);
  assert.deepEqual((await coverage.json()).summary, { indexedPhotos: 3 });

  const failing = await fetch(`${url}/api/coverage`);
  assert.equal(failing.status, 500);
  assert.match((await failing.json()).error, /could not be read/);
  assert.equal((await fetch(`${url}/api/coverage`, { method: 'POST' })).status, 404);
});
