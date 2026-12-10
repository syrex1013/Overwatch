import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const python = join(root, '.venv', 'bin', 'python');
const matcher = join(root, 'pilot', 'match.py');
const galleryRoot = join(root, '.pilot-cache', 'cities');

export { galleryRoot };

/**
 * City galleries built by `pilot/sync.py`. Empty on a fresh checkout, which simply skips
 * the gallery stage.
 */
export async function galleryIndex() {
  try {
    const entries = await readdir(galleryRoot);
    return entries.filter((name) => name.endsWith('.npz') && !name.endsWith('-salad.npz')).map((name) => join(galleryRoot, name));
  } catch {
    return [];
  }
}

async function matcherReady(galleries) {
  if (!galleries.some((path) => existsSync(path))) return false;
  try {
    await readFile(python);
    await readFile(matcher);
    return true;
  } catch {
    return false;
  }
}

// Persistent matcher daemon: model and gallery loads happen once per server
// process instead of on every request. Requests are serialized (the web
// layer already allows one analysis at a time).
let matcherChild = null;
let matcherBuffer = '';
let pendingAsk = null;
let askChain = Promise.resolve();

function settleAsk(error, line) {
  if (!pendingAsk) return;
  const pending = pendingAsk;
  pendingAsk = null;
  clearTimeout(pending.timer);
  if (error) pending.reject(error);
  else pending.resolve(line);
}

function drainAsk() {
  const end = matcherBuffer.indexOf('\n');
  if (end < 0) return;
  const line = matcherBuffer.slice(0, end);
  matcherBuffer = matcherBuffer.slice(end + 1);
  settleAsk(null, line);
}

function ensureMatcher() {
  if (matcherChild) return matcherChild;
  const child = spawn(python, [matcher, 'gallery-server'], { cwd: root });
  matcherChild = child;
  matcherBuffer = '';
  child.stderr.on('data', () => {});
  child.stdin.on('error', (error) => settleAsk(error));
  child.stdout.on('data', (chunk) => {
    matcherBuffer += chunk;
    drainAsk();
  });
  const gone = (error) => {
    if (matcherChild === child) matcherChild = null;
    settleAsk(error ?? new Error('Matcher exited.'));
  };
  child.on('error', gone);
  child.on('exit', () => gone(null));
  // The daemon must never keep a short-lived parent (CLI, tests) alive.
  child.unref();
  child.stdin.unref?.();
  child.stdout.unref?.();
  child.stderr.unref?.();
  process.once('exit', () => {
    try { child.kill(); } catch { /* already gone */ }
  });
  return child;
}

function askOnce(request) {
  return new Promise((resolve, reject) => {
    const child = ensureMatcher();
    pendingAsk = {
      resolve,
      reject,
      timer: setTimeout(() => child.kill('SIGKILL'), 300_000),
    };
    child.stdin.write(`${request}\n`);
    drainAsk();
  });
}

function ask(request) {
  const run = () => askOnce(request);
  const result = askChain.then(run, run);
  askChain = result.catch(() => {});
  return result;
}

/**
 * Rank one photo against the local city galleries.
 *
 * Returns null when the matcher environment or the galleries are missing, so the cascade
 * skips this stage instead of failing the whole analysis.
 */
export async function searchGalleries(image, { galleries = [], top = 6, verify = true, mode } = {}) {
  if (!(await matcherReady(galleries)) || !image?.bytes?.length) return null;
  const directory = await mkdtemp(join(tmpdir(), 'imageosint-gallery-'));
  const target = join(directory, `query.${image.extension}`);
  try {
    await writeFile(target, image.bytes, { mode: 0o600 });
    const stdout = await ask(JSON.stringify({ query: target, galleries, top, verify, mode }));
    const report = JSON.parse(stdout);
    if (report.error) throw new Error(report.error);
    return {
      galleries: Array.isArray(report.galleries) ? report.galleries : [],
      hits: Array.isArray(report.hits) ? report.hits : [],
      retrieval: Array.isArray(report.retrieval) ? report.retrieval : [],
    };
  } catch {
    return null;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Load matcher models and gallery arrays into the daemon at server startup,
 * so the first user search answers retrieval immediately. Fire-and-forget. */
export async function warmMatcher() {
  const galleries = await galleryIndex();
  if (!galleries.length) return;
  const bytes = await readFile(join(root, 'web', 'assets', 'warsaw.jpg'));
  await searchGalleries({ bytes, extension: 'jpg' }, { galleries, top: 1, verify: false, mode: 'modern' });
}
