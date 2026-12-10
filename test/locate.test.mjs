import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { defaultModel, readImage } from '../lib/locate.mjs';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPZkAAAAASUVORK5CYII=';
const image = Buffer.from(png, 'base64');
const cli = fileURLToPath(new URL('../imageosint.mjs', import.meta.url));
const run = promisify(execFile);

test('reads image content regardless of extension and rejects unsupported files', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'imageosint-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'photo.jpg');
  await writeFile(path, image);
  assert.deepEqual(await readImage(path), { bytes: image, extension: 'png' });
  await writeFile(path, 'not an image');
  await assert.rejects(readImage(path), /Unsupported image/);
});

test('CLI checks the free vision catalog and passes the image to OMP', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'imageosint-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'photo.jpg');
  await writeFile(path, image);
  await writeFile(join(directory, 'omp'), `#!/usr/bin/env node
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
process.stdin.resume();
process.stdin.on('end', () => {
  const args = process.argv.slice(2);
  if (args[0] === 'models') {
    assert.equal(args[1], 'xkiro');
    console.log(JSON.stringify({ models: [{
      provider: 'xkiro',
      id: 'qwen/qwen3-vl-plus:free',
      input: ['text', 'image'],
      cost: { input: 0, output: 0 },
    }] }));
  } else if (!args.at(-1).includes('Return only a JSON object')) {
    assert(args.at(-1).includes('Where was this photo taken?'));
    console.log('Warsaw, Poland — the Palace of Culture tower fills the frame.');
  } else {
    assert(args.includes('--model=${defaultModel}'));
    assert(args.includes('--no-tools') && args.includes('--no-session'));
    assert(args.at(-1).includes('Return only a JSON object'));
    assert(args.includes('@image.png'));
    assert.equal(readFileSync('image.png').toString('base64'), '${png}');
    if (process.env.TEST_LOCATION_REPORT === 'quota') {
      console.error('Working...');
      console.error('429 Free-model token quota exceeded.');
      process.exitCode = 1;
      return;
    }
    console.log(process.env.TEST_LOCATION_REPORT);
  }
});
`, { mode: 0o700 });

  const place = 'Palace of Culture and Science, Warsaw, Poland';
  const report = {
    clues: ['Tiered tower with a clock and spire'],
    candidates: [{ place, granularity: 'landmark', confidence: 'high', reason: 'Distinctive tower silhouette.' }],
    uncertainty: 'The exact camera position is unclear.',
  };
  const invoke = async (result, ...flags) => {
    const { stdout } = await run(process.execPath, [cli, '--json', ...flags, path], {
      env: {
        ...process.env,
        PATH: directory + delimiter + process.env.PATH,
        IMAGEOSINT_OFFLINE: '1',
        TEST_LOCATION_REPORT: result === null
          ? 'quota'
          : 'Location report\n```json\n' + JSON.stringify(result) + '\n```',
      },
    });
    return JSON.parse(stdout);
  };

  const { model, candidates } = await invoke(report);
  assert.equal(model, defaultModel);
  assert.equal(new URL(candidates[0].mapUrl).searchParams.get('query'), place);
  assert.deepEqual((await invoke({ ...report, clues: [], candidates: [] })).candidates, []);
  await assert.rejects(invoke(report, '--model', 'xkiro/unlisted:free'), /does not list/);
  await assert.rejects(invoke(null, '--model', defaultModel), /429 Free-model token quota exceeded/);
});
