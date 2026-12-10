import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { haversine } from './geo.mjs';

const userAgent = 'ImageOSINT/0.1 (local geolocation tool)';
const endpoint = 'https://commons.wikimedia.org/w/api.php';
const panoramaxEndpoint = 'https://api.panoramax.xyz/api/search';
const requestTimeout = 12_000;
const maxReferenceBytes = 4 * 1024 * 1024;
const allowedHosts = new Set(['upload.wikimedia.org', 'thumb.wikimedia.org']);
// Panoramax serves imagery from whichever instance captured it, so accept those
// domains plus the shared object storage the reference France instance uses.
const panoramaHostSuffixes = [
  '.panoramax.xyz',
  '.panoramax.fr',
  '.panoramax.ign.fr',
  '.panoramax.openstreetmap.fr',
  'panoramax-storage-public-fast.s3.gra.perf.cloud.ovh.net',
];
const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);

const stripHtml = (value) =>
  typeof value === 'string'
    ? value
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    : '';

function acceptedUrl(candidate) {
  if (typeof candidate !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  const permitted = allowedHosts.has(parsed.hostname)
    || panoramaHostSuffixes.some((suffix) => parsed.hostname.endsWith(suffix));
  if (!permitted) return null;
  return parsed.href;
}

/**
 * Wikimedia Commons images geotagged within `radius` metres of the point.
 * One request returns coordinates, thumbnail URL and attribution together.
 */
export async function commonsReferences({ latitude, longitude, radius, limit = 10 }, { fetchImpl = fetch } = {}) {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    formatversion: '2',
    generator: 'geosearch',
    ggscoord: `${latitude}|${longitude}`,
    ggsradius: String(Math.max(10, Math.min(10_000, Math.round(radius)))),
    ggslimit: String(Math.max(1, Math.min(30, limit))),
    ggsnamespace: '6',
    prop: 'imageinfo|coordinates',
    iiprop: 'url|extmetadata|size',
    iiurlwidth: '1024',
  });
  let body = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 600 * attempt * attempt));
    const response = await fetchImpl(`${endpoint}?${params}`, {
      headers: { 'User-Agent': userAgent, Accept: 'application/json' },
      signal: AbortSignal.timeout(requestTimeout),
    });
    if (!response.ok) throw new Error(`Commons geosearch failed with status ${response.status}.`);
    body = await response.json();
    // Commons search sheds load with a 200-status error body rather than a 5xx.
    if (body?.error?.code === 'cirrussearch-too-busy-error') {
      body = null;
      continue;
    }
    break;
  }
  const pages = Array.isArray(body?.query?.pages) ? body.query.pages : [];

  const references = [];
  for (const page of pages) {
    const info = Array.isArray(page.imageinfo) ? page.imageinfo[0] : null;
    const point = Array.isArray(page.coordinates) ? page.coordinates[0] : null;
    const imageUrl = acceptedUrl(info?.thumburl) ?? acceptedUrl(info?.url);
    if (!info || !point || !imageUrl) continue;
    const distance = haversine(
      { latitude, longitude },
      { latitude: point.lat, longitude: point.lon },
    );
    if (distance > radius) continue;
    const meta = info.extmetadata ?? {};
    references.push({
      id: `commons:${page.pageid}`,
      source: 'Wikimedia Commons',
      title: stripHtml(page.title).slice(0, 200),
      imageUrl,
      pageUrl: typeof info.descriptionurl === 'string' ? info.descriptionurl : null,
      latitude: point.lat,
      longitude: point.lon,
      distance: Math.round(distance),
      width: Number.isFinite(info.width) ? info.width : null,
      height: Number.isFinite(info.height) ? info.height : null,
      author: stripHtml(meta.Artist?.value).slice(0, 160) || null,
      license: stripHtml(meta.LicenseShortName?.value).slice(0, 80) || null,
      licenseUrl: acceptedUrl(meta.LicenseUrl?.value) ?? null,
      capturedAt: stripHtml(meta.DateTimeOriginal?.value).slice(0, 40) || null,
    });
  }
  references.sort((a, b) => a.distance - b.distance);
  return references;
}

/**
 * Street-level panoramas around a point from Panoramax, the open street-level
 * imagery network. Coverage is dense in France and thinner elsewhere, so an
 * empty answer is normal outside those areas.
 */
export async function panoramaxReferences({ latitude, longitude, radius, limit = 10 }, { fetchImpl = fetch } = {}) {
  const latitudeDelta = radius / 111_320;
  const longitudeDelta = radius / (111_320 * Math.max(0.01, Math.cos((latitude * Math.PI) / 180)));
  const bbox = [
    longitude - longitudeDelta,
    latitude - latitudeDelta,
    longitude + longitudeDelta,
    latitude + latitudeDelta,
  ].map((value) => value.toFixed(6)).join(',');

  let body;
  try {
    const response = await fetchImpl(`${panoramaxEndpoint}?bbox=${bbox}&limit=${Math.max(1, Math.min(50, limit))}`, {
      headers: { 'User-Agent': userAgent, Accept: 'application/geo+json' },
      signal: AbortSignal.timeout(requestTimeout),
    });
    if (!response.ok) return [];
    body = await response.json();
  } catch {
    return [];
  }

  const references = [];
  for (const feature of Array.isArray(body?.features) ? body.features : []) {
    const point = feature?.geometry?.coordinates;
    const properties = feature?.properties ?? {};
    if (!Array.isArray(point) || point.length < 2) continue;
    const [lon, lat] = point;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const imageUrl = acceptedUrl(properties['geovisio:thumbnail']) ?? acceptedUrl(properties['geovisio:image']);
    if (!imageUrl) continue;
    const distance = haversine({ latitude, longitude }, { latitude: lat, longitude: lon });
    if (distance > radius) continue;
    const pictureId = String(properties['geovisio:image'] ?? imageUrl).split('/').pop()?.replace(/\.[a-z]+$/i, '') ?? String(references.length);
    references.push({
      id: `panoramax:${pictureId}`,
      source: 'Panoramax',
      title: `${properties['geovisio:producer'] ?? 'Panoramax'} street-level photo`.slice(0, 200),
      imageUrl,
      pageUrl: acceptedUrl(properties['geovisio:image']) ?? null,
      latitude: lat,
      longitude: lon,
      distance: Math.round(distance),
      width: null,
      height: null,
      author: properties['geovisio:producer'] ?? null,
      license: properties.license ?? null,
      licenseUrl: null,
      capturedAt: typeof properties.datetime === 'string' ? properties.datetime.slice(0, 10) : null,
      streetLevel: true,
      azimuth: Number.isFinite(properties['view:azimuth']) ? properties['view:azimuth'] : null,
    });
  }
  references.sort((a, b) => a.distance - b.distance);
  return references;
}

/**
 * Reference photos near a point from every available source. Sources fail
 * independently: one being unreachable or empty never hides the other.
 */
export async function nearbyReferences({ latitude, longitude, radius, limit = 10 }, { fetchImpl = fetch } = {}) {
  const results = await Promise.allSettled([
    commonsReferences({ latitude, longitude, radius, limit }, { fetchImpl }),
    panoramaxReferences({ latitude, longitude, radius, limit }, { fetchImpl }),
  ]);
  const references = results.flatMap((result) => (result.status === 'fulfilled' ? result.value : []));
  references.sort((a, b) => a.distance - b.distance);
  return references.slice(0, Math.max(1, Math.min(60, limit)));
}

export async function downloadReferences(references, { fetchImpl = fetch } = {}) {
  if (references.length === 0) return { directory: null, files: [] };
  const directory = await mkdtemp(join(tmpdir(), 'imageosint-references-'));
  const files = [];
  try {
    for (const [index, reference] of references.entries()) {
      try {
        const response = await fetchImpl(reference.imageUrl, {
          headers: { 'User-Agent': userAgent, Accept: 'image/*' },
          signal: AbortSignal.timeout(requestTimeout),
        });
        if (!response.ok) continue;
        const contentType = String(response.headers.get('content-type') ?? '').split(';')[0];
        if (!allowedTypes.has(contentType)) continue;
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength === 0 || bytes.byteLength > maxReferenceBytes) continue;
        const path = join(directory, `${String(index).padStart(2, '0')}.jpg`);
        await writeFile(path, bytes, { mode: 0o600 });
        files.push({ ...reference, path, bytes: bytes.byteLength });
      } catch {
        continue;
      }
    }
  } catch (error) {
    await removeReferences(directory);
    throw error;
  }
  if (files.length === 0) {
    await removeReferences(directory);
    return { directory: null, files: [] };
  }
  return { directory, files };
}

export async function removeReferences(directory) {
  if (!directory) return;
  await rm(directory, { recursive: true, force: true }).catch(() => {});
}

export async function downloadedNames(directory) {
  return readdir(directory).catch(() => []);
}
