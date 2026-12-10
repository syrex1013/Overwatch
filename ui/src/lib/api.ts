import type { CityRow, Coverage, Report, RoadFile } from './types';

export const MAX_BYTES = 12 * 1024 * 1024;
export const SUPPORTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const SAMPLE = { url: '/assets/lublin-example.jpg', name: 'Cracow Gate example', label: 'Example' } as const;

/** Returns an error message, or null when the file is acceptable. */
export function validateImage(file: { size: number; type: string }): string | null {
  if (!file.size || file.size > MAX_BYTES || (file.type && !SUPPORTED_TYPES.includes(file.type))) {
    return 'Choose a JPEG, PNG or WebP between 1 byte and 12 MiB.';
  }
  return null;
}

export function locateEndpoint(opts: { forensics: boolean; lublinOnly: boolean }) {
  if (opts.forensics) return '/api/locate?forensics=1';
  return opts.lublinOnly ? '/api/locate?mode=lublin' : '/api/locate';
}

export function parseReportLine(line: string): Report | null {
  if (!line.trim()) return null;
  const report = JSON.parse(line) as Report;
  if (report.error) throw new Error(report.error);
  return report;
}

/** Incrementally split NDJSON text chunks into reports. */
export async function readNdjson(stream: ReadableStream<Uint8Array>, onReport: (r: Report) => void) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const handle = (line: string) => {
    const report = parseReportLine(line);
    if (report) onReport(report);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    lines.forEach(handle);
  }
  buffer += decoder.decode();
  handle(buffer);
}

export async function locate(
  body: Blob,
  opts: { forensics: boolean; lublinOnly: boolean },
  onReport: (r: Report) => void,
  signal?: AbortSignal,
) {
  const response = await fetch(locateEndpoint(opts), {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', Accept: 'application/x-ndjson' },
    body,
    signal,
  });
  if (response.body && response.headers.get('content-type')?.includes('application/x-ndjson')) {
    await readNdjson(response.body, onReport);
    return;
  }
  const report = (await response.json()) as Report;
  if (!response.ok) throw new Error(report.error);
  onReport(report);
}

export async function fetchSampleReport(): Promise<Report> {
  const response = await fetch('/assets/lublin-example.json');
  if (!response.ok) throw new Error('Sample report unavailable.');
  return response.json();
}

export const fetchCities = (): Promise<CityRow[]> =>
  fetch('/assets/cities.json').then((r) => r.json()).catch(() => []);

export const fetchRoads = (): Promise<RoadFile | null> =>
  fetch('/assets/lublin-road-map.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);

export async function fetchCoverage(): Promise<Coverage> {
  const response = await fetch('/api/coverage');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Coverage request failed.');
  return data;
}
