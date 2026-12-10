import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPZkAAAAASUVORK5CYII=';
const image = { bytes: Buffer.from(png, 'base64'), extension: 'png' };
const quota = '429 You\'ve reached today\'s free-model token quota. (param=free_token_quota_exceeded)';
const report = JSON.stringify({
  clues: ['yellow bench'],
  candidates: [{ place: 'Lublin, Poland', granularity: 'city', confidence: 'medium', latitude: 51.25, longitude: 22.57, radius_m: 400, reason: 'street furniture' }],
  uncertainty: 'no signage',
});

// The shim answers the catalog check for any provider and lets the first model
// fail with a quota error while the second one returns a report.
async function shim(t, firstModelFails) {
  const directory = await mkdtemp(join(tmpdir(), 'imageosint-vision-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'omp'), `#!/usr/bin/env node
const args = process.argv.slice(2);
process.stdin.resume();
process.stdin.on('end', () => {
  if (args[0] === 'models') {
    const provider = args[1];
    const models = provider === 'xkiro'
      ? [{ provider, id: 'qwen/qwen3-vl-plus:free', input: ['text', 'image'], cost: { input: 0, output: 0 } }]
      : [{ provider, id: 'nvidia/nemotron-3.5-super-vl:free', input: ['text', 'image'], cost: { input: 0, output: 0 } }];
    console.log(JSON.stringify({ models }));
    return;
  }
  const model = (args.find((arg) => arg.startsWith('--model=')) || '').slice(8);
  if (model.startsWith('xkiro/') && ${firstModelFails}) {
    console.error('Working...');
    console.error("${quota}");
    process.exitCode = 1;
    return;
  }
  console.log(${JSON.stringify(report)});
});
`, { mode: 0o700 });
  const previous = process.env.PATH;
  process.env.PATH = `${directory}:${previous}`;
  t.after(() => { process.env.PATH = previous; });
}

test('vision stage falls back to the next free model when the default is out of quota', async (t) => {
  await shim(t, true);
  const { locateAcrossModels, visionModels } = await import('../lib/vision.mjs');
  const answer = await locateAcrossModels(image);
  assert.equal(answer.model, visionModels[1]);
  assert.equal(answer.candidates[0].latitude, 51.25);
  assert.equal(answer.attempts.length, 2);
  assert.equal(answer.attempts[0].status, 'error');
  assert.match(answer.attempts[0].error, /free-model token quota/);
});

test('a pinned model never falls back', async (t) => {
  await shim(t, true);
  const { locateAcrossModels, visionModels } = await import('../lib/vision.mjs');
  await assert.rejects(
    locateAcrossModels(image, { model: visionModels[0] }),
    /No free vision model could read the image/,
  );
});

// The shim answers the one-line first read and then dies on the detailed report.
async function degradingShim(t) {
  const directory = await mkdtemp(join(tmpdir(), 'imageosint-vision-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'omp'), `#!/usr/bin/env node
const args = process.argv.slice(2);
process.stdin.resume();
process.stdin.on('end', () => {
  if (args[0] === 'models') {
    const provider = args[1];
    console.log(JSON.stringify({ models: [{ provider, id: 'qwen/qwen3-vl-plus:free', input: ['text', 'image'], cost: { input: 0, output: 0 } }] }));
    return;
  }
  const prompt = args[args.length - 1] || '';
  if (!prompt.includes('Return only a JSON object')) {
    console.log('Lublin | Poland | interlocking concrete pavers and coloured bins');
    return;
  }
  console.error('OMP request failed. Deadline exceeded');
  process.exitCode = 1;
});
`, { mode: 0o700 });
  const previous = process.env.PATH;
  process.env.PATH = `${directory}:${previous}`;
  t.after(() => { process.env.PATH = previous; });
}

test('a first read survives when the detailed estimate times out', async (t) => {
  await degradingShim(t);
  const { locateAcrossModels } = await import('../lib/vision.mjs');
  const answer = await locateAcrossModels(image);
  assert.equal(answer.degraded, true);
  assert.equal(answer.candidates.length, 1);
  assert.equal(answer.candidates[0].place, 'Lublin, Poland');
  assert.equal(answer.candidates[0].granularity, 'city');
  assert.equal(answer.candidates[0].latitude, null);
  assert.match(answer.uncertainty, /first-pass read/);
  assert.equal(answer.attempts[0].status, 'degraded');
});

test('the first read rejects prose and JSON instead of treating them as place names', async () => {
  const { parseFirstRead } = await import('../lib/locate.mjs');
  assert.equal(parseFirstRead('{"clues":["yellow bench"],"candidates":[]}'), null);
  assert.equal(parseFirstRead('Poland — Lublin. Two sentences.'), null);
  assert.deepEqual(parseFirstRead(' | Poland | flat paving'), { city: '', country: 'Poland', clue: 'flat paving', place: 'Poland' });
});
