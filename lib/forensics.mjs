import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const python = fileURLToPath(new URL('../.venv/bin/python', import.meta.url));
const script = fileURLToPath(new URL('../pilot/forensics.py', import.meta.url));

/**
 * Authenticity signals from pilot/forensics.py (ELA, double-JPEG, FFT
 * resampling, metadata consistency, noise blocks). Weak heuristics:
 * callers must not present them as proof. Returns null when python missing.
 */
export async function analyzeForensics(bytes) {
  if (!bytes?.length) return null;
  const directory = await mkdtemp(join(tmpdir(), 'imageosint-forensics-'));
  const target = join(directory, 'image.jpg');
  try {
    await writeFile(target, bytes, { mode: 0o600 });
    const { stdout } = await run(python, [script, target], { timeout: 30_000, maxBuffer: 1_048_576 });
    return JSON.parse(stdout);
  } catch {
    return null;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
