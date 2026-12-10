import { describe, expect, it } from 'vitest';
import { locateEndpoint, parseReportLine, readNdjson, validateImage } from './api';

describe('api helpers', () => {
  it('validates image size and type', () => {
    expect(validateImage({ size: 0, type: 'image/jpeg' })).not.toBeNull();
    expect(validateImage({ size: 20_000_000, type: 'image/jpeg' })).not.toBeNull();
    expect(validateImage({ size: 1024, type: 'image/gif' })).not.toBeNull();
    expect(validateImage({ size: 1024, type: 'image/jpeg' })).toBeNull();
  });

  it('builds locate endpoints', () => {
    expect(locateEndpoint({ forensics: true, lublinOnly: true })).toBe('/api/locate?forensics=1');
    expect(locateEndpoint({ forensics: false, lublinOnly: true })).toBe('/api/locate?mode=lublin');
    expect(locateEndpoint({ forensics: false, lublinOnly: false })).toBe('/api/locate');
  });

  it('parses NDJSON stream chunks', async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        ctrl.enqueue(encoder.encode('{"status":"searching","candidates":[],"clues":[],"uncertainty":""}\n{"status":'));
        ctrl.enqueue(encoder.encode('"done","candidates":[{"place":"Lublin"}],"clues":[],"uncertainty":""}\n'));
        ctrl.close();
      },
    });
    const out: unknown[] = [];
    await readNdjson(stream, (r) => out.push(r.candidates[0]?.place ?? r.status));
    expect(out).toEqual(['searching', 'Lublin']);
  });

  it('throws on error lines', () => {
    expect(() => parseReportLine('{"error":"bad image"}')).toThrow('bad image');
  });
});
