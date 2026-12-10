import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { maxImageBytes, parseImage } from './lib/locate.mjs';
import { referencePhotos } from './lib/lublin.mjs';
import { analyze, analyzeLublin } from './lib/analysis.mjs';
import { galleryRoot, warmMatcher } from './lib/gallery.mjs';
import { getCoverage } from './lib/coverage.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/candidate-map.js', ['candidate-map.js', 'text/javascript; charset=utf-8']],
  ['/coverage.js', ['coverage.js', 'text/javascript; charset=utf-8']],
  ['/globe.js', ['globe.js', 'text/javascript; charset=utf-8']],
  ['/trace.js', ['trace.js', 'text/javascript; charset=utf-8']],
  ['/coverage-map.js', ['coverage-map.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/assets/earth.jpg', ['assets/earth.jpg', 'image/jpeg']],
  ['/assets/warsaw.jpg', ['assets/warsaw.jpg', 'image/jpeg']],
  ['/assets/cities.json', ['assets/cities.json', 'application/json']],
  ['/assets/lublin-road-map.json', [new URL('./.pilot-cache/lublin-road-map.json', import.meta.url), 'application/json']],
  ['/assets/lublin-example.jpg', [new URL('./pilot/lublin/queries/gate-c.jpg', import.meta.url), 'image/jpeg']],
  ['/assets/lublin-example.json', [new URL('./pilot/lublin/example.json', import.meta.url), 'application/json']],
]);
const root = new URL('./web/', import.meta.url);
const dist = new URL('./ui/dist/', import.meta.url);
const builtTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2' };

// Serves the React build (ui/dist) when it exists; returns false so the legacy page and data routes still work.
async function serveBuilt(url, response) {
  const path = new URL(url, 'http://x').pathname;
  if (path.startsWith('/api/') || path.startsWith('/gallery/') || (path.startsWith('/assets/') && assets.has(path))) return false;
  const name = path === '/' ? 'index.html' : path.slice(1);
  if (!/^[A-Za-z0-9._\/-]+$/.test(name) || name.includes('..')) return false;
  try {
    const content = await readFile(new URL(name, dist));
    const type = builtTypes[name.slice(name.lastIndexOf('.'))] ?? 'application/octet-stream';
    response.writeHead(200, { 'Content-Type': type, 'Cache-Control': name.startsWith('static/') ? 'public, max-age=31536000, immutable' : 'no-store' });
    response.end(content);
    return true;
  } catch {
    return false;
  }
}

const policy = "default-src 'self'; img-src 'self' blob: data: https://tiles.openfreemap.org; connect-src 'self' https://tiles.openfreemap.org; worker-src 'self' blob:; child-src blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

function json(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

const referenceTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const referenceHosts = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);

function allowedReference(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && referenceHosts.has(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

export function createWorkspace(analyzeFn = analyze, analyzeLublinFn = analyzeLublin, coverageFn = getCoverage) {
  let analyzing = false;
  let referenceCount = 0;
  const references = new Map();
  const server = createServer({
    requestTimeout: 20_000,
    headersTimeout: 5_000,
    connectionsCheckingInterval: 2_000,
  }, async (request, response) => {
    response.setHeader('Content-Security-Policy', policy);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');

    const port = server.address().port;
    const host = request.headers.host;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      return json(response, 403, { error: 'Open ImageOSINT using its loopback URL.' });
    }

    const built = request.method === 'GET' ? await serveBuilt(request.url, response) : false;
    if (built) return;
    const reference = referencePhotos.get(request.url);
    if (request.method === 'GET' && (assets.has(request.url) || reference)) {
      const [file, type] = reference ? [reference.path, 'image/jpeg'] : assets.get(request.url);
      try {
        const content = await readFile(new URL(file, root));
        response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
        response.end(content);
      } catch {
        json(response, 500, { error: 'A workspace asset could not be loaded.' });
      }
      return;
    }

    // Photos from locally synced city galleries, referenced by candidate.reference.imageUrl.
    const galleryFile = request.method === 'GET'
      ? /^\/gallery\/([a-z0-9-]+)\/([A-Za-z0-9._-]+\.(?:jpe?g|png|webp))$/.exec(request.url)
      : null;
    if (galleryFile) {
      const [, city, name] = galleryFile;
      const candidates = [join(dirname(galleryRoot), city, name), join(galleryRoot, city, name)];
      for (const path of candidates) {
        if (!path.startsWith(dirname(galleryRoot) + sep)) continue;
        try {
          const content = await readFile(path);
          const type = name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
          response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=600' });
          response.end(content);
          return;
        } catch { /* try next candidate location */ }
      }
      return json(response, 404, { error: 'Gallery photo not found.' });
    }

    if (request.method === 'GET' && request.url.startsWith('/api/reference')) {
      const target = new URL(request.url, `http://${host}`).searchParams.get('id');
      const remote = references.get(target);
      if (!remote) return json(response, 404, { error: 'Reference image not found.' });
      try {
        const upstream = await fetch(remote, {
          headers: { 'User-Agent': 'ImageOSINT/0.1 (local geolocation tool)' },
          signal: AbortSignal.timeout(12_000),
        });
        const type = String(upstream.headers.get('content-type') ?? '').split(';')[0];
        if (!upstream.ok || !referenceTypes.has(type)) return json(response, 502, { error: 'Reference image could not be loaded.' });
        const bytes = Buffer.from(await upstream.arrayBuffer());
        if (bytes.length > 6 * 1024 * 1024) return json(response, 502, { error: 'Reference image is too large.' });
        response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, max-age=600' });
        response.end(bytes);
      } catch {
        json(response, 502, { error: 'Reference image could not be loaded.' });
      }
      return;
    }

    if (request.method === 'GET' && request.url === '/api/coverage') {
      try {
        return json(response, 200, await coverageFn());
      } catch {
        return json(response, 500, { error: 'Coverage data could not be read.' });
      }
    }

    const locateUrl = new URL(request.url, `http://${host}`);
    const localLublin = locateUrl.pathname === '/api/locate' && locateUrl.searchParams.get('mode') === 'lublin';
    const wantForensics = locateUrl.pathname === '/api/locate' && locateUrl.searchParams.get('forensics') === '1';
    if (request.method !== 'POST' || locateUrl.pathname !== '/api/locate') {
      return json(response, 404, { error: 'Route not found.' });
    }

    const { origin, 'content-type': type, 'content-length': length } = request.headers;
    if (origin && origin !== `http://${host}`) return json(response, 403, { error: 'Use the ImageOSINT workspace to submit images.' });
    if (type !== 'application/octet-stream') return json(response, 415, { error: 'Send a JPEG, PNG, or WebP image.' });
    if (Number(length) > maxImageBytes) {
      request.resume();
      return json(response, 413, { error: 'Choose an image up to 12 MiB.' });
    }

    let image;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > maxImageBytes) {
          request.resume();
          return json(response, 413, { error: 'Choose an image up to 12 MiB.' });
        }
        chunks.push(chunk);
      }
      image = parseImage(Buffer.concat(chunks, size));
    } catch (error) {
      if (!response.destroyed) json(response, 400, { error: error.message });
      return;
    }

    if (analyzing) return json(response, 409, { error: 'Another image is being analyzed. Try again when it finishes.' });
    analyzing = true;
    try {
      const streaming = (request.headers.accept ?? '').includes('application/x-ndjson');
      const emit = streaming ? (partial) => response.write(`${JSON.stringify(partial)}\n`) : null;
      if (streaming) {
        response.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
      }
      const result = await (localLublin
        ? analyzeLublinFn(image, emit ? { onPreliminary: emit } : {})
        : analyzeFn(image, { forensics: wantForensics, ...(emit ? { onPreliminary: emit } : {}) }));
      // Remote reference imagery is proxied so the page keeps a strict img-src policy.
      for (const candidate of result.candidates ?? []) {
        const remote = allowedReference(candidate.reference?.imageUrl);
        if (!remote) continue;
        if (references.size > 200) references.clear();
        const id = `r${++referenceCount}`;
        references.set(id, remote);
        candidate.reference.imageUrl = `/api/reference?id=${id}`;
      }
      if (streaming) {
        response.write(`${JSON.stringify(result)}\n`);
        response.end();
      } else {
        json(response, 200, result);
      }
    } catch (error) {
      if (streaming && !response.writableEnded) {
        response.write(`${JSON.stringify({ error: error.message })}\n`);
        response.end();
      } else if (!response.destroyed) {
        json(response, 502, { error: error.message });
      }
    } finally {
      analyzing = false;
    }
  });
  return server;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const port = Number(process.env.PORT ?? 4173);
  const server = createWorkspace();
  server.listen(port, '127.0.0.1', () => {
    console.log(`ImageOSINT is running at http://127.0.0.1:${server.address().port}`);
  });
  warmMatcher().catch(() => {});
}
