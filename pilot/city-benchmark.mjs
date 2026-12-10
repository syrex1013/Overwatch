import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { analyzeLublin } from '../lib/analysis.mjs';
import { searchGalleries, galleryIndex } from '../lib/gallery.mjs';
import { readImage } from '../lib/locate.mjs';
import { haversine } from '../lib/geo.mjs';

const { values } = parseArgs({ options: {
  manifest: { type: 'string' },
  candidate: { type: 'string', multiple: true },
  baseline: { type: 'string', multiple: true },
  smoke: { type: 'boolean' },
} });
if (!values.manifest) throw new Error('Provide --manifest <queries.json>.');
const manifest = resolve(values.manifest);
const { queries } = JSON.parse(await readFile(manifest, 'utf8'));
if (!Array.isArray(queries) || !queries.length) throw new Error('Expected nonempty queries array.');
const active = (await galleryIndex()).filter((path) => /\/lublin[^/]*\.npz$/.test(path));
const baseline = values.baseline?.map((path) => resolve(path)) ?? active;
const candidate = values.candidate?.map((path) => resolve(path)) ?? active;
if (!baseline.length || !candidate.length) throw new Error('Provide Lublin baseline and candidate indexes.');
const fixtures = new Set();
const sites = new Set();
for (const query of queries) {
  if (!['screenshot', 'photo'].includes(query.kind) || typeof query.file !== 'string'
      || typeof query.inCity !== 'boolean' || typeof query.covered !== 'boolean'
      || (query.inCity && (!Number.isFinite(query.latitude) || !Number.isFinite(query.longitude) || !query.site))
      || (query.covered && !query.inCity)) throw new Error(`Invalid query manifest entry: ${query.file}`);
  const imagePath = resolve(dirname(manifest), query.file);
  if (fixtures.has(imagePath)) throw new Error(`Repeated query file: ${query.file}`);
  fixtures.add(imagePath);
  if (query.inCity) sites.add(query.site);
}
const positives = queries.filter((query) => query.inCity).length;
const negatives = queries.filter((query) => !query.covered).length;
if (!values.smoke && (positives < 120 || negatives < 50 || sites.size < 40)) {
  throw new Error('Acceptance needs 120 in-city queries across 40 sites and 50 negatives.');
}

function measure(query, hit) {
  return hit && query.inCity ? haversine(query, hit) : null;
}

function metrics(rows) {
  const summarize = (key) => {
    const data = rows.map((row) => row[key]);
    const latencies = data.map((item) => item.ms).sort((a, b) => a - b);
    return {
      within50m: data.filter(({ verified, error }) => verified && error !== null && error <= 50).length,
      falsePins: rows.filter((row) => row[key].verified && (!row.covered || row[key].error > 50)).length,
      abstentions: data.filter(({ status }) => status === 'no-match').length,
      retrievalAt50m: data.filter(({ nearby }) => nearby).length,
      p95ms: latencies[Math.max(0, Math.ceil(data.length * 0.95) - 1)] ?? null,
    };
  };
  return { queries: rows.length, baseline: summarize('baseline'), candidate: summarize('candidate') };
}

const rows = [];
for (const query of queries) {
  const image = await readImage(resolve(dirname(manifest), query.file));
  const t0 = performance.now();
  const old = await searchGalleries(image, { galleries: baseline });
  if (!old) throw new Error(`Baseline matcher failed for ${query.file}`);
  const elapsedOld = Math.round(performance.now() - t0);
  let retrieved;
  const t1 = performance.now();
  const fresh = await analyzeLublin(image, {
    galleryIndex: async () => candidate,
    searchGalleries: async (bytes, options) => {
      retrieved = await searchGalleries(bytes, options);
      return retrieved;
    },
  });
  if (!retrieved) throw new Error(`Candidate matcher failed for ${query.file}`);
  const best = old.hits[0];
  const compare = (status, error, hits, ms) => ({
    status, error, nearby: hits.some((hit) => (measure(query, hit) ?? Infinity) <= 50),
    verified: status === 'verified', ms,
  });
  rows.push({
    file: query.file, site: query.site, kind: query.kind, inCity: query.inCity, covered: query.covered,
    baseline: compare(best?.geometry ? 'verified' : best?.similarity >= 0.35 ? 'area' : 'no-match',
      measure(query, best), old.hits, elapsedOld),
    candidate: compare(fresh.status, measure(query, fresh.candidates[0]), retrieved.retrieval,
      Math.round(performance.now() - t1)),
  });
}
const covered = metrics(rows.filter((row) => row.covered));
const inCity = metrics(rows.filter((row) => row.inCity));
const negative = metrics(rows.filter((row) => !row.covered));
const passed = !values.smoke && covered.queries > 0 && covered.candidate.within50m / covered.queries >= 0.90
  && inCity.candidate.within50m / inCity.queries >= 0.75 && negative.candidate.falsePins === 0;
console.log(JSON.stringify({
  passed, smoke: Boolean(values.smoke), covered, inCity, negative,
  screenshots: metrics(rows.filter((row) => row.kind === 'screenshot')),
  photos: metrics(rows.filter((row) => row.kind === 'photo')),
  rows,
}, null, 2));
if (!values.smoke && !passed) process.exitCode = 1;
