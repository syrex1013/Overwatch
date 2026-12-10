// Append-only, hash-chained audit log (JSONL). Each entry hashes the previous
// entry's hash, so tampering with lines in the middle breaks verification.
// Local investigation tooling: opt-in via IMAGEOSINT_AUDIT_LOG path; off by default.

import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export function auditPath(env = process.env) {
  return env.IMAGEOSINT_AUDIT_LOG || null;
}

function chainHash(prevHash, entry) {
  const { hash, ...rest } = entry;
  return createHash('sha256').update(`${prevHash ?? ''}\n${JSON.stringify(rest)}`).digest('hex');
}

/** Build one chained entry. Pure: caller supplies timestamp for determinism in tests. */
export function chainEntry(prevHash, { timestamp = new Date().toISOString(), action, detail = {} } = {}) {
  if (typeof action !== 'string' || !action.trim()) throw new TypeError('audit entry needs an action.');
  const entry = {
    timestamp,
    action: action.slice(0, 120),
    detail: sanitize(detail),
    prevHash: prevHash ?? null,
  };
  entry.hash = chainHash(prevHash, entry);
  return entry;
}

function sanitize(detail) {
  // Never write secrets or raw image bytes to the log.
  const out = {};
  for (const [key, value] of Object.entries(detail ?? {})) {
    if (/token|secret|password|bytes|base64/i.test(key)) continue;
    out[key] = typeof value === 'string' ? value.slice(0, 300) : value;
  }
  return out;
}

export async function readAuditLog(path) {
  try {
    const text = await readFile(path, 'utf8');
    return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

/** Verify chain linkage + hashes. Returns {ok, entries, brokenAt}. */
export function verifyAuditLog(entries) {
  let prev = null;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.prevHash !== prev) return { ok: false, entries: entries.length, brokenAt: i };
    if (entry.hash !== chainHash(prev, entry)) return { ok: false, entries: entries.length, brokenAt: i };
    prev = entry.hash;
  }
  return { ok: true, entries: entries.length, brokenAt: null };
}

export async function appendAudit(path, action, detail = {}) {
  const entries = await readAuditLog(path).catch(() => []);
  const prev = entries.at(-1)?.hash ?? null;
  const entry = chainEntry(prev, { action, detail });
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  return entry;
}
