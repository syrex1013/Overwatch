import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createWorkspace } from '../web.mjs';

test('workspace serves its UI and only analyzes local, supported image requests', async (t) => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPZkAAAAASUVORK5CYII=', 'base64');
  const report = { clues: [], candidates: [], uncertainty: 'The image has no geographic clues.' };
  let analyzed = 0;
  const server = createWorkspace(async (image, options) => {
    analyzed++;
    assert.deepEqual(image, { bytes: png, extension: 'png' });
    if (options?.forensics) assert.deepEqual(options, { forensics: true });
    return report;
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Image geolocation/);
  const example = await fetch(`${url}/assets/lublin-example.json`);
  assert.equal(example.status, 200);
  const exampleResult = await example.json();
  assert.equal(exampleResult.pilot.status, 'match');
  const reference = await fetch(url + exampleResult.candidates[0].reference.imageUrl);
  assert.equal(reference.headers.get('Content-Type'), 'image/jpeg');
  await reference.arrayBuffer();
  assert.equal((await fetch(`${url}/pilot/lublin/unlisted.jpg`)).status, 404);

  const submit = (body, origin = url) => fetch(`${url}/api/locate`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/octet-stream' },
    body,
  });
  assert.equal((await submit(png, 'http://example.test')).status, 403);
  assert.equal((await submit('unsupported')).status, 400);
  const success = await submit(png);
  assert.equal(success.status, 200);
  assert.deepEqual(await success.json(), report);
  assert.equal(analyzed, 1);
  const forensicSubmit = await fetch(`${url}/api/locate?forensics=1`, {
    method: 'POST',
    headers: { Origin: url, 'Content-Type': 'application/octet-stream' },
    body: png,
  });
  assert.equal(forensicSubmit.status, 200);
  assert.deepEqual(await forensicSubmit.json(), report);
  assert.equal(analyzed, 2);
});

test('workspace streams a preliminary NDJSON report when requested', async (t) => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jPZkAAAAASUVORK5CYII=', 'base64');
  const server = createWorkspace(async (_image, options) => {
    await options.onPreliminary({ status: 'searching', candidates: [], matches: [] });
    return { status: 'verified', candidates: [], matches: [] };
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(`${url}/api/locate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', Accept: 'application/x-ndjson' },
    body: png,
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /ndjson/);
  const lines = (await response.text()).trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].status, 'searching');
  assert.equal(lines[1].status, 'verified');
});
