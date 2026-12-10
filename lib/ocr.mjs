import { execFile } from 'node:child_process';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);

const cacheDir = fileURLToPath(new URL('../.pilot-cache', import.meta.url));
const sourcePath = fileURLToPath(new URL('../pilot/ocr.swift', import.meta.url));
const binaryPath = join(cacheDir, 'ocr');
const buildTimeout = 120_000;
const readTimeout = 30_000;

let enginePromise = null;

const exists = async (path) => {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
};

async function hasCommand(command) {
  try {
    await run('/usr/bin/env', ['which', command], { timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Build (once) the macOS Vision helper from pilot/ocr.swift. Returns the binary
 * path, or null when Xcode command line tools are unavailable.
 */
async function buildVisionHelper() {
  if (process.platform !== 'darwin') return null;
  if (!(await hasCommand('swiftc'))) return null;
  const binary = await stat(binaryPath).catch(() => null);
  const source = await stat(sourcePath).catch(() => null);
  if (binary && source && binary.mtimeMs >= source.mtimeMs) return binaryPath;
  await run('/bin/mkdir', ['-p', cacheDir], { timeout: 5_000 });
  await run('swiftc', ['-O', sourcePath, '-o', binaryPath], { timeout: buildTimeout });
  return (await exists(binaryPath)) ? binaryPath : null;
}

function parseVisionRows(stdout) {
  const lines = [];
  for (const row of stdout.split('\n')) {
    if (!row.trim()) continue;
    const [confidence, x, y, width, height, ...rest] = row.split('\t');
    const text = rest.join('\t').trim();
    if (!text) continue;
    const numeric = Number(confidence);
    lines.push({
      text,
      confidence: Number.isFinite(numeric) ? numeric : null,
      box: {
        x: Number(x),
        y: Number(y),
        width: Number(width),
        height: Number(height),
      },
    });
  }
  return lines;
}

async function detectEngine() {
  const helper = await buildVisionHelper().catch(() => null);
  if (helper) return { kind: 'vision', helper };
  if (await hasCommand('tesseract')) return { kind: 'tesseract' };
  return null;
}

function engine() {
  enginePromise ??= detectEngine();
  return enginePromise;
}

async function readWithVision(helper, path) {
  const { stdout } = await run(helper, [path], { timeout: readTimeout, maxBuffer: 2 * 1024 * 1024 });
  return parseVisionRows(stdout);
}

async function readWithTesseract(path) {
  const { stdout } = await run('tesseract', [path, 'stdout', '--psm', '6'], {
    timeout: readTimeout,
    maxBuffer: 2 * 1024 * 1024,
  });
  return stdout
    .split('\n')
    .map((text) => text.trim())
    .filter(Boolean)
    .map((text) => ({ text, confidence: null, box: null }));
}

/**
 * Recognise the text visible in an image.
 *
 * Returns `{ engine, lines }` where each line is `{ text, confidence, box }`.
 * `engine` is null when no recogniser is available, in which case the caller
 * should treat the image as unreadable rather than as having no text.
 */
export async function readText(bytes, options = {}) {
  const settings = await engine();
  if (!settings) return { engine: null, lines: [] };
  const directory = await mkdtemp(join(tmpdir(), 'imageosint-ocr-'));
  const path = join(directory, 'frame.png');
  try {
    await writeFile(path, bytes, { mode: 0o600 });
    const lines = settings.kind === 'vision'
      ? await readWithVision(settings.helper, path)
      : await readWithTesseract(path);
    return { engine: settings.kind, lines };
  } catch {
    return { engine: settings.kind, lines: [] };
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}
