import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { appendAudit, chainEntry, readAuditLog, verifyAuditLog } from '../lib/audit.mjs';

test('hash chain verifies and detects tampering', () => {
  const a = chainEntry(null, { timestamp: '2026-01-01T00:00:00.000Z', action: 'analyze', detail: { candidates: 2 } });
  const b = chainEntry(a.hash, { timestamp: '2026-01-01T00:01:00.000Z', action: 'export' });
  assert.equal(verifyAuditLog([a, b]).ok, true);
  const tampered = { ...b, action: 'delete' };
  const result = verifyAuditLog([a, tampered]);
  assert.equal(result.ok, false);
  assert.equal(result.brokenAt, 1);
});

test('secrets are stripped from detail', () => {
  const entry = chainEntry(null, { action: 'x', detail: { token: 'abc', note: 'ok' } });
  assert.equal(entry.detail.token, undefined);
  assert.equal(entry.detail.note, 'ok');
});

test('append and read roundtrip on disk', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'imageosint-audit-'));
  try {
    const path = join(dir, 'audit.jsonl');
    await appendAudit(path, 'analyze', { model: 'test' });
    await appendAudit(path, 'export', { format: 'json' });
    const entries = await readAuditLog(path);
    assert.equal(entries.length, 2);
    assert.equal(verifyAuditLog(entries).ok, true);
    await writeFile(path, `${JSON.stringify({ ...entries[0], action: 'forged' })}\n${JSON.stringify(entries[1])}\n`);
    assert.equal(verifyAuditLog(await readAuditLog(path)).ok, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
