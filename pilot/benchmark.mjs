import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { defaultModel, locate, readImage } from '../lib/locate.mjs';

const project = new URL('../', import.meta.url);
const data = new URL('./lublin/', import.meta.url);
const { sites } = JSON.parse(await readFile(new URL('references.json', data), 'utf8'));
const live = process.argv.includes('--live');
const run = promisify(execFile);
const { stdout } = await run(fileURLToPath(new URL('.venv/bin/python', project)),
  [fileURLToPath(new URL('./match.py', import.meta.url)), 'benchmark'], { timeout: 180_000 });
const rows = JSON.parse(stdout);
const normalize = (text) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const positives = rows.filter(({ expected }) => expected);
const negatives = rows.filter(({ expected }) => !expected);
const count = (rows, predicate) => rows.filter(predicate).length;
const correctName = (expected, place) => Boolean(expected && sites[expected].aliases.some(
  (alias) => normalize(place).includes(normalize(alias))));

if (live) {
  for (const row of rows) {
    const input = await readImage(fileURLToPath(new URL(`queries/${row.file}`, data)));
    const start = performance.now();
    try {
      const report = await locate(input);
      row.omp = { places: report.candidates.map((candidate) => candidate.place) };
    } catch (error) {
      row.omp = { error: error.message };
    }
    row.omp.ms = Math.round(performance.now() - start);
    console.error(`${row.file}: ${row.omp.error ?? row.omp.places[0] ?? 'abstained'}`);
  }
}

const avg = (values) => Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
const summary = {
  indexedQueries: positives.length,
  outOfGalleryQueries: negatives.length,
  retrievalTop1: count(positives, (row) => row.retrieval[0] === row.expected),
  retrievalTop3: count(positives, (row) => row.retrieval.slice(0, 3).includes(row.expected)),
  validReferenceMatches: count(positives, (row) => row.match?.site === row.expected),
  incorrectReferenceMatches: count(rows, (row) => row.match && row.match.site !== row.expected),
  outOfGalleryAbstentions: count(negatives, (row) => !row.match),
  meanLocalMatchingMs: avg(rows.map((row) => row.ms)),
};
if (live) Object.assign(summary, {
  baselineModel: defaultModel,
  baselineTop1: count(positives, (row) => correctName(row.expected, row.omp.places?.[0] ?? '')),
  baselineTop3: count(positives, (row) => row.omp.places?.slice(0, 3).some((place) => correctName(row.expected, place))),
  hybridTop1: count(positives, (row) => row.match
    ? row.match.site === row.expected : correctName(row.expected, row.omp.places?.[0] ?? '')),
  baselineErrors: count(rows, (row) => row.omp.error),
  meanBaselineMs: avg(rows.map((row) => row.omp.ms)),
});
console.log(JSON.stringify({ date: new Date().toISOString(), summary, rows }, null, 2));
