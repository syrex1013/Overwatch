import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { locate } from './locate.mjs';

const run = promisify(execFile);
const pilot = new URL('../pilot/', import.meta.url);
const python = fileURLToPath(new URL('../.venv/bin/python', import.meta.url));
const matcher = fileURLToPath(new URL('match.py', pilot));
const index = new URL('../.pilot-cache/lublin.npz', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('lublin/references.json', pilot), 'utf8'));

export const referencePhotos = new Map(manifest.images.map((image) => [
  `/pilot/lublin/${image.file}`,
  { ...image, path: new URL(`lublin/references/${image.file}`, pilot) },
]));

export async function findReference(image) {
  if (!existsSync(python) || !existsSync(index)) return { status: 'unavailable' };
  try {
    const query = run(python, [matcher, 'query'], { timeout: 25_000, maxBuffer: 64 * 1024 });
    query.child.stdin.on('error', () => {});
    query.child.stdin.end(image.bytes);
    const { stdout } = await query;
    const { match } = JSON.parse(stdout);
    return match ? { status: 'match', match } : { status: 'no-match' };
  } catch {
    return { status: 'unavailable' };
  }
}

export async function locateWithReferences(image) {
  const { status, match } = await findReference(image);
  if (status !== 'match') return { ...await locate(image), pilot: { status } };
  return { ...matchReport(match), pilot: { status } };
}

export function matchReport(match) {
  const imageUrl = `/pilot/lublin/${match.file}`;
  const photo = referencePhotos.get(imageUrl);
  const site = manifest.sites[photo.site];
  const place = `${site.name}, Lublin, Poland`;
  const [latitude, longitude] = site.coordinates;
  const params = new URLSearchParams({ api: '1', query: `${latitude},${longitude}` });
  return {
    model: 'cosplace-resnet18-lightglue',
    clues: [`${match.inliers} image features align geometrically with a Lublin reference photograph.`],
    candidates: [{
      place,
      granularity: 'landmark',
      confidence: 'high',
      reason: `The reference and source share ${match.inliers} geometrically consistent features.`,
      latitude,
      longitude,
      radius: Math.max(25, Math.round(Math.sqrt(match.inliers) * 3)),
      mapUrl: `https://www.google.com/maps/search/?${params}`,
      source: 'reference',
      reference: {
        imageUrl, source: photo.source, author: photo.author, year: photo.year,
        license: photo.license, licenseUrl: photo.licenseUrl, inliers: match.inliers,
      },
    }],
    uncertainty: 'The pin marks the photographed landmark. The camera position has not been estimated.',
  };
}
