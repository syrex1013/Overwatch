import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const python = join(root, '.venv', 'bin', 'python');
const infoScript = join(root, 'pilot', 'coverage_info.py');

/** Kilometers from meters, rounded for display. */
export const km = (meters) => Math.round((meters / 1000) * 10) / 10;

/**
 * Read the `coverage` summary from the head of a city_coverage.py GeoJSON report.
 * The full file can be tens of megabytes of segments, so only its prefix is parsed.
 */
export function parseRoadCoverageHeader(head) {
  const match = /"coverage":\s*\{([^}]*)\}/.exec(head ?? '');
  if (!match) return null;
  let parsed;
  try {
    parsed = JSON.parse(`{${match[1]}}`);
  } catch {
    return null;
  }
  const { segments, camera_proximity_gaps: gaps, total_m: totalM, without_camera_m: withoutM } = parsed;
  if (![segments, gaps, totalM, withoutM].every((value) => Number.isFinite(value)) || totalM <= 0) return null;
  return {
    segments,
    gaps,
    totalM,
    withoutM,
    coveredM: totalM - withoutM,
    coveredPct: Math.round(((totalM - withoutM) / totalM) * 1000) / 10,
  };
}

/** Bucket geolocated points into grid cells for the coverage map. */
export function aggregateGrid(points, maxAcross = 140) {
  const usable = points.filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
  if (!usable.length) return null;
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const point of usable) {
    west = Math.min(west, point.longitude);
    east = Math.max(east, point.longitude);
    south = Math.min(south, point.latitude);
    north = Math.max(north, point.latitude);
  }
  const span = Math.max(east - west, north - south);
  if (!(span > 0)) return null;
  const cell = span / maxAcross;
  const cells = new Map();
  for (const point of usable) {
    const col = Math.floor((point.longitude - west) / cell);
    const row = Math.floor((point.latitude - south) / cell);
    const key = `${col},${row}`;
    const existing = cells.get(key);
    if (existing) existing.count++;
    else cells.set(key, {
      latitude: Math.round((south + (row + 0.5) * cell) * 1e5) / 1e5,
      longitude: Math.round((west + (col + 0.5) * cell) * 1e5) / 1e5,
      count: 1,
    });
  }
  return {
    bounds: { west, south, east, north },
    cellDegrees: Math.round(cell * 1e6) / 1e6,
    cells: [...cells.values()],
  };
}

function bump(map, key) {
  if (key) map[key] = (map[key] ?? 0) + 1;
}

/** Summarize catalog records while streaming them, optionally collecting deduped points. */
export function summarizeRecords(records, seen = null, points = null) {
  const summary = { records: 0, sources: {}, licenses: {}, bbox: null, capturedFrom: null, capturedTo: null };
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (const record of records) {
    summary.records++;
    bump(summary.sources, record.source);
    bump(summary.licenses, record.license);
    const { latitude, longitude } = record;
    if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
      west = Math.min(west, longitude); east = Math.max(east, longitude);
      south = Math.min(south, latitude); north = Math.max(north, latitude);
      const key = record.source && record.title ? `${record.source}|${record.title}` : `${latitude},${longitude}`;
      if (!seen || !seen.has(key)) {
        seen?.add(key);
        points?.push({ latitude, longitude });
      }
    }
    const captured = Number(record.captured_at);
    if (Number.isFinite(captured) && captured > 0) {
      summary.capturedFrom = summary.capturedFrom == null ? captured : Math.min(summary.capturedFrom, captured);
      summary.capturedTo = summary.capturedTo == null ? captured : Math.max(summary.capturedTo, captured);
    }
  }
  if (west <= east) summary.bbox = { west, south, east, north };
  return summary;
}

async function readCatalog(path, seen, points) {
  const records = [];
  const lines = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.trim()) continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      // A truncated final line from an interrupted sync should not lose the rest.
    }
  }
  return summarizeRecords(records, seen, points);
}

async function readBuildInfo(paths) {
  if (!paths.length) return {};
  try {
    const stdout = await new Promise((resolve, reject) => {
      execFile(python, [infoScript, ...paths], { cwd: root, timeout: 60_000, maxBuffer: 4 * 1024 * 1024 },
        (error, out) => (error ? reject(error) : resolve(out)));
    });
    return JSON.parse(stdout);
  } catch {
    return {};
  }
}

async function statOrNull(path) {
  try {
    return await stat(path);
  } catch {
    return null;
  }
}

async function listGalleries(citiesDir) {
  const galleries = [];
  const groups = [
    { dir: citiesDir, status: 'active', prefix: '' },
    { dir: join(citiesDir, 'staging'), status: 'staging', prefix: 'staging/' },
  ];
  for (const { dir, status, prefix } of groups) {
    let names = [];
    try {
      names = await readdir(dir);
    } catch {
      continue;
    }
    for (const name of names.filter((entry) => entry.endsWith('.npz')).sort()) {
      galleries.push({ slug: name.slice(0, -4), status, indexPath: join(dir, name), indexName: `${prefix}${name}` });
    }
  }
  return galleries;
}

async function thumbnailCount(dir) {
  try {
    return (await readdir(dir)).filter((name) => /\.(jpe?g|png|webp)$/i.test(name)).length;
  } catch {
    return null;
  }
}

async function landmarkCoverage(pilotDir) {
  let references = { sites: {}, images: [] };
  let queries = { images: [] };
  try {
    references = JSON.parse(await readFile(join(pilotDir, 'references.json'), 'utf8'));
  } catch { /* committed pilot data missing: report an empty section */ }
  try {
    queries = JSON.parse(await readFile(join(pilotDir, 'queries.json'), 'utf8'));
  } catch { /* as above */ }
  const landmarks = Object.entries(references.sites ?? {}).map(([id, site]) => {
    const refs = (references.images ?? []).filter((image) => image.site === id);
    const licenses = {};
    for (const image of refs) bump(licenses, image.license);
    return {
      id,
      name: site.name,
      latitude: site.coordinates?.[0] ?? null,
      longitude: site.coordinates?.[1] ?? null,
      references: refs.length,
      queries: (queries.images ?? []).filter((image) => image.site === id).length,
      licenses,
    };
  });
  return {
    landmarks,
    referencePhotos: landmarks.reduce((sum, site) => sum + site.references, 0),
    queryPhotos: landmarks.reduce((sum, site) => sum + site.queries, 0),
    negatives: (queries.images ?? []).filter((image) => !image.site).length,
  };
}

async function roadCoverage(path) {
  const info = await statOrNull(path);
  if (!info) return null;
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(8192);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const summary = parseRoadCoverageHeader(buffer.subarray(0, bytesRead).toString('utf8'));
    return summary ? { ...summary, generatedAt: info.mtime.toISOString() } : null;
  } finally {
    await handle.close();
  }
}

/**
 * Aggregate every local dataset the workspace can match against: the committed Lublin
 * landmark pilot, synced city galleries and their geolocated catalogs, and the road
 * proximity report. Missing pieces come back null/empty so the tab can say what to sync.
 */
export async function buildCoverage({
  pilotDir = join(root, 'pilot', 'lublin'),
  citiesDir = join(root, '.pilot-cache', 'cities'),
  roadCoveragePath = join(root, '.pilot-cache', 'lublin-road-coverage.geojson'),
  indexedInfo = null,
} = {}) {
  const [landmarks, roads, galleryFiles] = await Promise.all([
    landmarkCoverage(pilotDir),
    roadCoverage(roadCoveragePath),
    listGalleries(citiesDir),
  ]);
  const info = indexedInfo ?? await readBuildInfo(galleryFiles.map((gallery) => gallery.indexPath));

  const seen = new Set();
  const points = [];
  const catalogs = new Map();
  try {
    const names = await readdir(citiesDir);
    for (const name of names.filter((entry) => entry.endsWith('.jsonl')).sort()) {
      const slug = name.split('.')[0];
      catalogs.set(slug, await readCatalog(join(citiesDir, name), seen, points));
    }
  } catch { /* no catalogs synced yet */ }

  const galleries = [];
  for (const gallery of galleryFiles) {
    const fileStat = await statOrNull(gallery.indexPath);
    const built = info[gallery.indexPath] ?? {};
    galleries.push({
      slug: gallery.slug,
      status: gallery.status,
      updatedAt: fileStat?.mtime.toISOString() ?? null,
      indexed: built.indexed ?? null,
      dinoVectors: built.dinoVectors ?? null,
      city: built.city ?? null,
      label: built.label ?? null,
      radiusM: built.radiusM ?? null,
      centre: Number.isFinite(built.latitude) && Number.isFinite(built.longitude)
        ? { latitude: built.latitude, longitude: built.longitude } : null,
      bbox: built.bbox ?? null,
      sources: built.sources ?? {},
      licenses: built.licenses ?? {},
      catalog: catalogs.get(gallery.slug) ?? null,
      thumbnailFiles: gallery.status === 'active' ? await thumbnailCount(join(citiesDir, gallery.slug)) : null,
      error: built.error ?? null,
    });
  }

  const indexedTotal = (status) => galleries
    .filter((gallery) => gallery.status === status && Number.isFinite(gallery.indexed))
    .reduce((sum, gallery) => sum + gallery.indexed, 0);

  return {
    builtAt: new Date().toISOString(),
    summary: {
      landmarkSites: landmarks.landmarks.length,
      landmarkReferencePhotos: landmarks.referencePhotos,
      landmarkQueryPhotos: landmarks.queryPhotos,
      benchmarkNegatives: landmarks.negatives,
      indexedPhotos: indexedTotal('active'),
      stagedPhotos: indexedTotal('staging'),
      catalogRecords: seen.size,
      roadTotalKm: roads ? km(roads.totalM) : null,
      roadGapKm: roads ? km(roads.withoutM) : null,
      roadCoveredPct: roads?.coveredPct ?? null,
    },
    landmarks: landmarks.landmarks,
    galleries,
    roads,
    roadsAttribution: '© OpenStreetMap contributors',
    map: aggregateGrid(points),
    notes: [
      'Road coverage measures camera proximity within 50 m. It does not confirm that a reference frame sees the same view.',
      'Catalog records are geolocated photos returned by a sync; indexed photos are the downloaded frames embedded in a gallery.',
      'Staged galleries are measured here but are not searched until they pass validation and are promoted.',
    ],
  };
}

async function coverageSignature(options) {
  const parts = [];
  const probe = async (path) => {
    const info = await statOrNull(path);
    parts.push(info ? `${path}:${info.mtimeMs}:${info.size}` : `${path}:missing`);
  };
  await probe(join(options.pilotDir ?? join(root, 'pilot', 'lublin'), 'references.json'));
  await probe(join(options.pilotDir ?? join(root, 'pilot', 'lublin'), 'queries.json'));
  await probe(options.roadCoveragePath ?? join(root, '.pilot-cache', 'lublin-road-coverage.geojson'));
  const citiesDir = options.citiesDir ?? join(root, '.pilot-cache', 'cities');
  for (const dir of [citiesDir, join(citiesDir, 'staging')]) {
    try {
      for (const name of (await readdir(dir)).sort()) {
        if (/\.(npz|jsonl)$/.test(name)) await probe(join(dir, name));
      }
    } catch { /* directory not synced yet */ }
  }
  return parts.join('\n');
}

let cached = { signature: null, promise: null };

/** Cached coverage report; rebuilt only when an underlying dataset file changes. */
export async function getCoverage(options = {}) {
  if (options.pilotDir || options.citiesDir || options.roadCoveragePath || options.indexedInfo) {
    return buildCoverage(options);
  }
  const signature = await coverageSignature(options);
  if (cached.signature === signature && cached.promise) return cached.promise;
  const promise = buildCoverage(options);
  cached = { signature, promise };
  try {
    return await promise;
  } catch (error) {
    cached = { signature: null, promise: null };
    throw error;
  }
}
