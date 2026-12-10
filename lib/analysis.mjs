import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { mkdtemp, open as openFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { locateAcrossModels as locateVision } from './vision.mjs';
import { parseImage } from './locate.mjs';
import { parseExifGps, parseExifMetadata } from './exif.mjs';
import { readText } from './ocr.mjs';
import { parseStamp } from './stamp.mjs';
import { galleryIndex, searchGalleries } from './gallery.mjs';
import { reverseGeocode, formatCoordinates, geocodePlace, haversine } from './geo.mjs';
import { nearbyReferences, downloadReferences, removeReferences } from './reference.mjs';
import { findReference, matchReport } from './lublin.mjs';
import { findRegion } from './region.mjs';
import { analyzeForensics } from './forensics.mjs';

const run = promisify(execFile);
const python = fileURLToPath(new URL('../.venv/bin/python', import.meta.url));
const matcher = fileURLToPath(new URL('../pilot/match.py', import.meta.url));

const referenceRadii = [250, 1000, 4000];

// Nominatim and Commons are optional enrichment. Set IMAGEOSINT_OFFLINE=1 to keep
// every lookup local (tests rely on this, and so does anyone with no network).
const offline = process.env.IMAGEOSINT_OFFLINE === '1';

// Unrelated scenes score around 0.2 with CosPlace, so a hit below this is noise rather
// than a weak candidate.
const gallerySimilarityFloor = 0.35;
// Similarity alone cannot confirm a scene, but when the nearest gallery photos all
// cluster in one small area the photo is very likely from that corner of the city.
const clusterSimilarityFloor = 0.24;
const clusterMeanFloor = 0.22;
const clusterSpreadLimit = 300;
const clusterMinimumMembers = 5;

/** A coordinate burned into the pixels by a camera or GPS-stamp app. */
export function stampCandidate(stamp) {
  const accuracy = Number.isFinite(stamp.accuracy) ? ` Reported accuracy ${stamp.accuracy} m.` : '';
  const elevation = Number.isFinite(stamp.elevation) ? ` Elevation ${stamp.elevation} m.` : '';
  return {
    place: null,
    granularity: 'landmark',
    confidence: 'high',
    reason: `Coordinates printed in the image itself.${accuracy}${elevation}`,
    latitude: stamp.latitude,
    longitude: stamp.longitude,
    radius: stamp.radius,
    mapUrl: null,
    source: 'stamp',
  };
}

export function exifCandidate(gps) {
  return {
    place: null,
    granularity: 'landmark',
    confidence: 'high',
    reason: 'GPS coordinates embedded in the image EXIF metadata.',
    latitude: gps.latitude,
    longitude: gps.longitude,
    radius: 10,
    mapUrl: null,
    source: 'exif',
  };
}

/**
 * Median position of the nearest gallery photos, when they agree closely enough to
 * mean something. Returns null for scattered hits, which carry no location signal.
 */
export function galleryCluster(hits) {
  if (!Array.isArray(hits) || hits.length < clusterMinimumMembers) return null;
  const usable = hits.filter((hit) => Number.isFinite(hit.latitude) && Number.isFinite(hit.longitude));
  if (usable.length < clusterMinimumMembers) return null;
  const top = Math.max(...usable.map((hit) => Number(hit.similarity) || 0));
  const mean = usable.reduce((sum, hit) => sum + (Number(hit.similarity) || 0), 0) / usable.length;
  if (top < clusterSimilarityFloor || mean < clusterMeanFloor) return null;
  const latitude = median(usable.map((hit) => hit.latitude));
  const longitude = median(usable.map((hit) => hit.longitude));
  const metres = (hit) => Math.hypot(
    (hit.latitude - latitude) * 111_320,
    (hit.longitude - longitude) * 111_320 * Math.cos((latitude * Math.PI) / 180),
  );
  const members = usable.filter((hit) => metres(hit) <= clusterSpreadLimit);
  if (members.length < clusterMinimumMembers) return null;
  const spread = Math.max(...members.map(metres));
  return { latitude, longitude, spread, members: members.length, similarity: top };
}


function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** A photo from a locally synced city gallery, verified or only similar. */
export function galleryCandidate(hit, verified) {
  const inliers = hit.geometry?.inliers ?? null;
  const mapillary = hit.source === 'mapillary' && /^\d+$/.test(hit.title);
  const dir = hit.directory ? String(hit.directory).split(/[\\/]/).filter(Boolean).pop() : null;
  return {
    place: null,
    granularity: 'city',
    confidence: verified ? 'high' : 'medium',
    reason: verified
      ? `Matches a geotagged ${hit.source} photo in the ${hit.gallery} gallery: ${inliers} geometrically consistent features.`
      : `Closest photo in the ${hit.gallery} gallery (similarity ${Number(hit.similarity).toFixed(2)}); the scene was not geometrically confirmed.`,
    latitude: hit.latitude,
    longitude: hit.longitude,
    radius: verified ? 60 : 600,
    mapUrl: null,
    source: 'gallery',
    reference: {
      gallery: hit.gallery,
      imageUrl: `/gallery/${encodeURIComponent(dir || hit.gallery)}/${encodeURIComponent(hit.file)}`,
      source: mapillary ? `https://www.mapillary.com/app/?pKey=${hit.title}` : hit.sourceUrl || hit.source,
      sourceLabel: mapillary ? 'Mapillary' : hit.sourceUrl ? hit.source : null,
      author: hit.author || (mapillary ? null : hit.title),
      authorUrl: mapillary && hit.author ? `https://www.mapillary.com/app/user/${encodeURIComponent(hit.author)}` : null,
      license: hit.license || null,
      licenseUrl: mapillary ? 'https://creativecommons.org/licenses/by-sa/4.0/' : hit.licenseUrl || null,
      inliers,
      ratio: hit.geometry?.ratio ?? null,
      similarity: Number(hit.similarity),
    },
  };
}

/** Up to three display candidates: the confirmed/cluster primary first, then
 * distinct high-priority leads. Leads stay low-confidence search hints. */
function topMatches(hits, primaryCandidate = null, primaryHit = null) {
  const primary = primaryCandidate || primaryHit;
  const rest = [...hits]
    .filter((hit) => hit !== primaryHit && Number.isFinite(hit.latitude) && Number.isFinite(hit.longitude))
    .sort((a, b) => (b.priority ?? b.similarity) - (a.priority ?? a.similarity));
  const picked = [];
  const ids = new Set();
  const slots = 3 - (primary ? 1 : 0);
  const take = (hit) => {
    const key = `${hit.source}/${hit.title}`;
    if (ids.has(key)) return;
    ids.add(key);
    picked.push(hit);
  };
  const spaced = (hit) => [primary, ...picked].filter(Boolean).every((other) => haversine(hit, other) >= 75);
  for (const hit of rest) {
    if (picked.length >= slots) break;
    if (spaced(hit)) take(hit);
  }
  for (const hit of rest) {
    if (picked.length >= slots) break;
    take(hit);
  }
  const leaders = primaryHit ? [primaryHit, ...picked] : picked;
  const points = [primary, ...leaders.filter((hit) => hit !== primaryHit)].filter(Boolean);
  const spread = points.length > 1
    ? Math.max(...points.map((hit) => Math.max(...points.map((other) => haversine(hit, other)))))
    : 0;
  const radius = Math.ceil(Math.max(600, spread) / 100) * 100;
  const lead = (hit) => {
    if (hit === primaryHit && primaryCandidate) return primaryCandidate;
    const candidate = galleryCandidate(hit, false);
    candidate.confidence = 'low';
    candidate.radius = radius;
    candidate.reason = 'Visually similar reference photo. Camera position is an approximate search lead.';
    return attachMapUrls(candidate);
  };
  return [
    ...(primaryCandidate && !primaryHit ? [primaryCandidate] : []),
    ...leaders.map(lead),
  ].slice(0, 3);
}

export async function analyzeLublin(image, deps = {}) {
  const galleries = (await (deps.galleryIndex ?? galleryIndex)())
    .filter((path) => /(?:^|\/)lublin[^/]*\.npz$/.test(path));
  const search = deps.searchGalleries ?? searchGalleries;
  if (deps.onPreliminary) {
    const prelim = lublinReport(
      await search(image, { galleries, top: 24, mode: 'lublin', verify: false }), galleries);
    prelim.status = 'searching';
    prelim.uncertainty = 'Top matches found. Confirming the scene geometry…';
    await deps.onPreliminary(prelim);
  }
  return lublinReport(await search(image, { galleries, top: 24, mode: 'lublin' }), galleries);
}

function lublinReport(found, galleries) {
  const hits = found?.hits ?? [];
  const verified = hits.filter((hit) => hit.geometry)
    .sort((a, b) => b.geometry.inliers - a.geometry.inliers || b.geometry.coverage - a.geometry.coverage);
  const best = verified[0];
  const distance = (hit) => haversine(best, hit);
  const neighbors = best ? verified.slice(1).filter((hit) =>
    (hit.source !== best.source || hit.title !== best.title) && distance(hit) >= 5 && distance(hit) <= 50) : [];
  const conflicting = best && verified.slice(1).some((hit) =>
    distance(hit) > 80 && hit.geometry.inliers >= best.geometry.inliers * 0.6);
  const strong = best && best.geometry.inliers >= 70 && best.geometry.ratio >= 0.55 && best.geometry.coverage >= 0.055;
  const status = best && !conflicting ? (strong || neighbors.length ? 'verified' : 'area') : 'no-match';
  const candidates = [];
  const supportingFrames = [];
  if (status !== 'no-match') {
    const exact = status === 'verified';
    const candidate = galleryCandidate(best, exact);
    candidate.confidence = exact ? 'high' : 'low';
    candidate.granularity = exact ? 'street' : 'neighborhood';
    candidate.radius = exact ? 50 : 150;
    candidate.reason = exact
      ? 'Geometric evidence supports this street-level candidate.'
      : 'One reference aligned, with insufficient evidence for a street-level pin.';
    candidates.push(attachMapUrls(candidate));
    for (const hit of [best, ...neighbors.slice(0, 3)]) {
      supportingFrames.push(galleryCandidate(hit, true).reference);
    }
  }
  const closest = best ?? hits.reduce((a, b) => !a || b.similarity > a.similarity ? b : a, null);
  const ranked = [...hits].filter((hit) => Number.isFinite(hit.latitude) && Number.isFinite(hit.longitude))
    .sort((a, b) => (b.priority ?? b.similarity) - (a.priority ?? a.similarity));
  const rankedHits = [];
  const alternatives = [];
  const ids = new Set();
  for (const hit of [...(candidates.length ? [best] : []), ...ranked]) {
    const key = `${hit.source}/${hit.title}`;
    if (ids.has(key)) continue;
    ids.add(key);
    if (rankedHits.some((other) => haversine(hit, other) < 75)) alternatives.push(hit);
    else rankedHits.push(hit);
    if (rankedHits.length === 3) break;
  }
  const displayed = [...rankedHits, ...alternatives].slice(0, 3);
  const matches = displayed.map((hit) => {
    if (hit === best && candidates.length) return candidates[0];
    const estimate = galleryCandidate(hit, false);
    const spread = Math.max(600, ...displayed.map((other) => haversine(hit, other)));
    estimate.radius = Math.ceil(spread / 100) * 100;
    estimate.confidence = 'low';
    estimate.reason = 'Visually similar reference photo. Camera position is an approximate search lead.';
    return attachMapUrls(estimate);
  });
  const uncertainty = candidates.length
    ? 'The estimate uses the reference camera position. The submitted camera may have been offset.'
    : matches.length ? `${conflicting ? 'Geometric matches point to different locations. ' : ''}Search circles reflect how far apart the displayed matches are, with a 600 m minimum.`
      : galleries.length ? 'No dependable geometric match in the local Lublin gallery.'
        : 'No local Lublin gallery is available.';
  return {
    model: 'lublin-local', status, candidates, matches, supportingFrames, uncertainty,
    comparison: closest ? galleryCandidate(closest, Boolean(closest.geometry)).reference : null,
    clues: supportingFrames.length ? [`${supportingFrames.length} matching reference viewpoints.`] : [],
    stages: [{ stage: 'gallery', status, galleries: galleries.length, tested: hits.length }],
  };
}

async function runVerify(imageBytes, references) {
  if (references.length === 0) return new Map();
  let directory = null;
  let tempDir = null;
  try {
    const downloaded = await downloadReferences(references);
    directory = downloaded.directory;
    if (downloaded.files.length === 0) return new Map();
    tempDir = await mkdtemp(join(tmpdir(), 'imageosint-query-'));
    const imagePath = join(tempDir, 'query.jpg');
    await writeFile(imagePath, imageBytes, { mode: 0o600 });
    const payload = JSON.stringify({
      query: imagePath,
      references: downloaded.files.map((file) => ({ id: file.id, path: file.path })),
    });
    const { stdout } = await run(python, [matcher, 'verify'], {
      input: payload,
      encoding: 'utf8',
      timeout: 90_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout);
    const result = new Map();
    for (const entry of parsed) {
      if (entry?.id && entry.geometry) result.set(entry.id, entry.geometry);
    }
    return result;
  } catch {
    return new Map();
  } finally {
    await removeReferences(directory);
    if (tempDir) await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

function attachMapUrls(candidate) {
  const point = candidate.latitude != null && candidate.longitude != null
    ? { latitude: candidate.latitude, longitude: candidate.longitude }
    : null;
  if (candidate.mapUrl) return candidate;
  const place = candidate.place ?? (point ? formatCoordinates(point) : 'unknown');
  return {
    ...candidate,
    mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(point ? `${point.latitude},${point.longitude}` : place)}`,
  };
}

// A model can name a place and still refuse to guess coordinates. Geocoding the
// name keeps the answer usable at city scale instead of discarding it.
async function ensureCoordinates(candidates, report, geocode) {
  if (offline) return candidates;
  const placed = [];
  for (const candidate of candidates) {
    if (candidate.latitude != null || candidate.longitude != null || !candidate.place) {
      placed.push(candidate);
      continue;
    }
    try {
      const hit = await geocode(candidate.place);
      if (!hit) {
        placed.push(candidate);
        continue;
      }
      const radius = candidate.granularity === 'country' ? 25_000
        : candidate.granularity === 'region' ? 15_000
          : 6_000;
      report.stages.push({ stage: 'geocode', status: 'match', place: hit.displayName });
      placed.push({
        ...candidate,
        latitude: hit.latitude,
        longitude: hit.longitude,
        radius,
        reason: `${candidate.reason} Coordinates resolve the named place rather than the camera.`,
      });
    } catch (error) {
      report.stages.push({ stage: 'geocode', status: 'error', error: error.message });
      placed.push(candidate);
    }
  }
  return placed;
}

function mergeReference(candidate, reference, geometry) {
  return {
    ...candidate,
    place: candidate.place ?? reference.title,
    latitude: reference.latitude,
    longitude: reference.longitude,
    radius: Math.max(25, Math.round(Math.sqrt(geometry.inliers) * 2)),
    confidence: candidate.confidence === 'low' ? 'medium' : candidate.confidence,
    source: 'reference',
    reference: {
      imageUrl: reference.imageUrl,
      source: reference.pageUrl,
      author: reference.author,
      year: reference.capturedAt,
      license: reference.license,
      licenseUrl: reference.licenseUrl,
      inliers: geometry.inliers,
      ratio: geometry.ratio,
      distance: reference.distance,
    },
  };
}

export async function analyze(image, options = {}) {
  const model = options.model ?? null;
  const deps = options.deps ?? {};
  const findReferenceFn = deps.findReference ?? findReference;
  const locateVisionFn = deps.locateVision ?? locateVision;
  const reverseGeocodeFn = deps.reverseGeocode ?? reverseGeocode;
  const geocodePlaceFn = deps.geocodePlace ?? geocodePlace;
  const nearbyReferencesFn = deps.nearbyReferences ?? nearbyReferences;
  const runVerifyFn = deps.runVerify ?? runVerify;
  const readTextFn = deps.readText ?? readText;
  const galleryIndexFn = deps.galleryIndex ?? galleryIndex;
  const searchGalleriesFn = deps.searchGalleries ?? searchGalleries;
  const report = {
    model: null,
    clues: [],
    candidates: [],
    uncertainty: '',
    stages: [],
  };
  if (options.forensics) {
    const runForensicsFn = deps.runForensics ?? analyzeForensics;
    try {
      report.forensics = await runForensicsFn(image.bytes);
      report.stages.push({ stage: 'forensics', status: report.forensics ? 'done' : 'unavailable' });
    } catch (error) {
      report.stages.push({ stage: 'forensics', status: 'error', error: error.message });
    }
  }

  // 1. EXIF analysis first: GPS ground truth when present, plus camera
  // metadata (make, model, date/time, dimensions) reported either way.
  const gps = parseExifGps(image.bytes);
  const exifMetadata = parseExifMetadata(image.bytes);
  const hasExifMetadata = exifMetadata && Object.values(exifMetadata).some((value) => value != null);
  if (hasExifMetadata) report.exif = exifMetadata;
  if (gps) {
    const candidate = attachMapUrls(exifCandidate(gps));
    if (hasExifMetadata) candidate.exif = exifMetadata;
    report.model = 'exif-gps';
    report.clues = ['Embedded GPS coordinates in the image metadata.'];
    report.candidates = [candidate];
    report.uncertainty = 'Coordinates come from image metadata and should be verified against the scene.';
    report.stages.push({ stage: 'exif', status: 'match', latitude: gps.latitude, longitude: gps.longitude });
    try {
      const place = await reverseGeocodeFn({ latitude: gps.latitude, longitude: gps.longitude });
      if (place?.displayName) {
        candidate.address = place;
        candidate.place = place.displayName;
      }
    } catch {
      // Geocoding is cosmetic; keep the coordinates.
    }
    return report;
  }
  report.stages.push(hasExifMetadata
    ? { stage: 'exif', status: 'metadata', ...exifMetadata }
    : { stage: 'exif', status: 'absent' });

  // 2. Text analysis second: OCR the image, return printed coordinates when
  // present, and keep other recognised text as a hint for later stages.
  let recognised = { engine: null, lines: [] };
  try {
    recognised = await readTextFn(image.bytes);
  } catch (error) {
    report.stages.push({ stage: 'text', status: 'error', error: error.message });
  }
  const parsedLines = recognised.lines.filter((line) => (line.confidence ?? 1) >= 0.3);
  const readableLines = parsedLines.filter((line) => (line.confidence ?? 1) >= 0.5).map((line) => line.text);
  const recognisedText = parsedLines.map((line) => line.text).join(' | ');
  if (recognised.engine && readableLines.length > 0) report.text = readableLines.slice(0, 12);
  if (!recognised.engine) {
    report.stages.push({ stage: 'text', status: 'unavailable' });
  } else {
    const stamp = parseStamp(parsedLines);
    if (stamp) {
      const candidate = attachMapUrls(stampCandidate(stamp));
      report.model = 'image-text';
      report.clues = readableLines.slice(0, 6);
      report.candidates = [candidate];
      report.uncertainty = 'The coordinates are printed in the image, so they describe where the stamp was made rather than proving the scene around it.';
      report.stages.push({
        stage: 'stamp',
        status: 'match',
        latitude: stamp.latitude,
        longitude: stamp.longitude,
        accuracy: stamp.accuracy,
      });
      try {
        const place = await reverseGeocodeFn({ latitude: stamp.latitude, longitude: stamp.longitude });
        if (place?.displayName) {
          candidate.address = place;
          candidate.place = place.displayName;
          candidate.reason = `${candidate.reason} Nearest address: ${place.displayName.slice(0, 200)}.`;
        }
      } catch {
        // Geocoding is cosmetic; keep the coordinates.
      }
      return report;
    }
    report.stages.push({ stage: 'stamp', status: 'absent', lines: parsedLines.length });
  }

  // 3. Lublin reference short circuit.
  const lublin = await findReferenceFn(image);
  if (lublin.status === 'match') {
    const lublinReport = matchReport(lublin.match);
    report.model = lublinReport.model;
    report.clues = lublinReport.clues;
    report.candidates = lublinReport.candidates.map((candidate) => attachMapUrls(candidate));
    report.uncertainty = lublinReport.uncertainty;
    report.pilot = { status: lublin.status };
    report.stages.push({ stage: 'lublin', status: 'match', inliers: lublinReport.candidates[0]?.reference?.inliers });
    return report;
  }
  if (lublin.status === 'no-match') {
    report.stages.push({ stage: 'lublin', status: 'no-match' });
  } else {
    report.stages.push({ stage: 'lublin', status: 'unavailable' });
  }

  // 4. Local city galleries: photos synced by pilot/sync.py and embedded with CosPlace.
  let galleryHit = null;
  let clusterCandidate = null;
  try {
    const galleries = await galleryIndexFn();
    if (!galleries.length) {
      report.stages.push({ stage: 'gallery', status: 'absent' });
    } else {
      let found = null;
      if (options.onPreliminary) {
        const prelim = await searchGalleriesFn(image, { galleries, mode: 'modern', verify: false });
        if (prelim?.hits?.length) {
          await options.onPreliminary({
            ...report,
            status: 'searching',
            candidates: [],
            matches: topMatches(prelim.hits),
            comparison: galleryCandidate(prelim.hits[0], false).reference,
            regionCandidates: findRegion(prelim.hits, { precision: options.regionPrecision ?? 4 }),
            uncertainty: 'Top matches found. Confirming the scene geometry…',
          });
        }
      }
      found = await searchGalleriesFn(image, { galleries, mode: 'modern' });
      if (found?.hits?.length) report.regionCandidates = findRegion(found.hits, { precision: options.regionPrecision ?? 4 });
      const best = found?.hits?.[0];
      const similarity = Number(best?.similarity ?? 0);
      const cluster = best?.geometry ? null : galleryCluster(found?.hits ?? []);
      if (!best || (similarity < gallerySimilarityFloor && !best.geometry && !cluster)) {
        report.stages.push({ stage: 'gallery', status: 'no-match', galleries: galleries.length });
      } else if (cluster) {
        // No photo confirms the scene, but the nearest ones agree on a spot.
        clusterCandidate = attachMapUrls({
          ...galleryCandidate({ ...best, latitude: cluster.latitude, longitude: cluster.longitude }, false),
          confidence: 'low',
          radius: Math.max(250, Math.round(cluster.spread * 2)),
          reason: `${cluster.members} of the nearest photos in the ${best.gallery} gallery sit within ${Math.round(cluster.spread)} m of this point and look alike (similarity ${cluster.similarity.toFixed(2)}). The scene itself was not geometrically confirmed.`,
        });
        galleryHit = clusterCandidate;
        try {
          const place = await reverseGeocodeFn({ latitude: cluster.latitude, longitude: cluster.longitude });
          if (place?.displayName) {
            clusterCandidate.address = place;
            clusterCandidate.place = place.displayName;
            galleryHit = clusterCandidate;
          }
        } catch {
          // Geocoding is cosmetic; keep the coordinates.
        }
        report.matches = topMatches(found.hits ?? [], galleryHit, null);
        report.stages.push({
          stage: 'gallery',
          status: 'cluster',
          similarity: Number(best.similarity.toFixed(3)),
          members: cluster.members,
          spread: Math.round(cluster.spread),
        });
      } else {
        const verified = Boolean(best.geometry);
        galleryHit = attachMapUrls(galleryCandidate(best, verified));
        report.stages.push({
          stage: 'gallery',
          status: verified ? 'match' : 'weak',
          similarity: Number(best.similarity.toFixed(3)),
          inliers: best.geometry?.inliers ?? null,
        });
        if (verified) {
          report.model = 'city-gallery';
          report.clues = [
            `Scene matches a geotagged ${best.source} photo within ${galleryHit.radius} m of the pin.`,
            `${best.geometry.inliers} geometrically consistent features aligned with the gallery photo.`,
            `Gallery: ${best.gallery}.`,
          ];
          report.candidates = [galleryHit];
          report.uncertainty = 'A matched gallery photo proves the scene, so the pin sits where that photo was taken; the camera may have moved a short distance inside the same view.';
          try {
            const place = await reverseGeocodeFn({ latitude: best.latitude, longitude: best.longitude });
            if (place?.displayName) {
              galleryHit.address = place;
              galleryHit.place = place.displayName;
            }
          } catch {
            // Geocoding is cosmetic; keep the coordinates.
          }
          report.matches = topMatches(found.hits ?? [], galleryHit, best);
          return report;
        }
      }
    }
  } catch (error) {
    report.stages.push({ stage: 'gallery', status: 'error', error: error.message });
  }

  // 5. Vision model candidates.
  let visionReport;
  try {
    visionReport = await locateVisionFn(image, model ?? undefined, {
      hints: recognisedText,
    });
  } catch (error) {
    report.stages.push({ stage: 'vision', status: 'error', error: error.message });
    if (galleryHit) {
      // The model is rate limited but the local gallery still ranked a photo: report it
      // plainly as a similarity guess instead of handing back nothing.
      report.model = 'city-gallery';
      report.clues = [`Closest photo in the local ${galleryHit.reference.gallery} gallery.`];
      report.candidates = [galleryHit];
      report.uncertainty = `The vision model was unavailable (${error.message}). This pin is the nearest gallery photo by image similarity and was not confirmed.`;
      return report;
    }
    report.uncertainty = error.message;
    return report;
  }
  report.model = visionReport.model;
  report.clues = visionReport.clues;
  if (visionReport.firstRead) report.firstRead = visionReport.firstRead;
  report.candidates = (await ensureCoordinates(visionReport.candidates, report, geocodePlaceFn))
    .map((candidate) => attachMapUrls(candidate));
  if (Array.isArray(visionReport.attempts) && visionReport.attempts.length > 1) {
    report.stages.push({
      stage: 'models',
      status: 'fallback',
      tried: visionReport.attempts.map((attempt) => `${attempt.model}: ${attempt.status}`),
    });
  }

  // A tight gallery cluster comes from real photos of the place; a country-level model
  // guess does not. When the model cannot narrow the country or contradicts the cluster
  // by tens of kilometres, the cluster leads and the model stays as an alternative.
  if (clusterCandidate && report.candidates.length > 0) {
    const guess = report.candidates[0];
    const coarse = guess.granularity === 'country' || guess.granularity === 'region' || guess.latitude == null;
    const away = !coarse && haversine(guess.latitude, guess.longitude, clusterCandidate.latitude, clusterCandidate.longitude) > 50_000;
    if (coarse || away) {
      report.candidates = [clusterCandidate, ...report.candidates];
      report.clues = [
        `${clusterCandidate.reason.split('. ')[0]}.`,
        ...report.clues.slice(0, 2),
      ];
      report.stages.push({
        stage: 'arbitrate',
        status: 'gallery-first',
        reason: coarse ? 'model stopped at country level' : 'model contradicts the gallery cluster',
      });
    }
  }

  // Snap coordinates to a human-readable place name without letting geocoding failures block.
  for (const candidate of report.candidates) {
    if (candidate.latitude == null || candidate.longitude == null) continue;
    let place = null;
    try {
      place = await reverseGeocodeFn({ latitude: candidate.latitude, longitude: candidate.longitude });
    } catch {
      // Geocoding is cosmetic; keep the coordinates.
    }
    if (place?.displayName) {
      candidate.address = place;
      candidate.place = candidate.place ?? place.displayName;
      continue;
    }
    // No address near the estimate: keep it as a soft hint and stop calling it
    // a precise answer, because a coordinate in open water is almost always
    // invented rather than observed.
    if (candidate.confidence === 'high') candidate.confidence = 'medium';
    report.stages.push({ stage: 'plausibility', status: 'unconfirmed', place: candidate.place ?? null });
  }
  if (report.candidates.length === 0 && galleryHit) report.candidates = [galleryHit];
  report.uncertainty = visionReport.uncertainty;
  report.stages.push({ stage: 'vision', status: 'ok', candidates: report.candidates.length });

  // 6. Street-level reference verification for candidates that carry coordinates.
  // A six-kilometre city pin cannot be confirmed by photos taken within 250 m of a
  // guessed centre, so only reasonably tight candidates are worth verifying.
  const anchored = offline
    ? []
    : report.candidates.filter((candidate) => candidate.latitude != null && candidate.longitude != null
      && candidate.confidence !== 'low'
      && (candidate.radius == null || candidate.radius <= 2000));
  if (report.candidates.length > 0 && anchored.length === 0) {
    report.stages.push({
      stage: 'references',
      status: 'skipped',
      reason: offline ? 'offline mode' : 'pin too coarse to verify',
    });
  }
  const verified = [];
  for (const candidate of anchored) {
    let references = [];
    for (const radius of referenceRadii) {
      try {
        references = await nearbyReferencesFn({ latitude: candidate.latitude, longitude: candidate.longitude, radius, limit: 12 });
      } catch {
        references = [];
      }
      if (references.length >= 3) break;
    }
    if (references.length === 0) {
      report.stages.push({ stage: 'references', status: 'none', latitude: candidate.latitude, longitude: candidate.longitude });
      continue;
    }
    const geometry = await runVerifyFn(image.bytes, references);
    const best = references
      .map((reference) => ({ reference, geometry: geometry.get(reference.id) }))
      .filter((entry) => entry.geometry)
      .sort((a, b) => b.geometry.inliers - a.geometry.inliers)[0];
    if (!best) {
      report.stages.push({ stage: 'verify', status: 'no-match', latitude: candidate.latitude, longitude: candidate.longitude, references: references.length });
      continue;
    }
    const upgraded = mergeReference(candidate, best.reference, best.geometry);
    verified.push(upgraded);
    report.stages.push({
      stage: 'verify',
      status: 'match',
      latitude: candidate.latitude,
      longitude: candidate.longitude,
      inliers: best.geometry.inliers,
      ratio: best.geometry.ratio,
      reference: best.reference.id,
    });
  }

  if (verified.length > 0) {
    const verifiedKeys = new Set(verified.map((candidate) => `${candidate.latitude},${candidate.longitude}`));
    const rest = report.candidates.filter((candidate) => !verifiedKeys.has(`${candidate.latitude},${candidate.longitude}`));
    report.candidates = [...verified, ...rest].slice(0, 3);
  }

  return report;
}

export async function locateWithReferences(path, model) {
  const handle = await openFile(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || !info.size) throw new Error('Use a regular image file between 1 byte and 12 MiB.');
    const chunks = [];
    for await (const chunk of handle.createReadStream({ autoClose: false, end: 12 * 1024 * 1024 })) {
      chunks.push(chunk);
    }
    const { parseImage } = await import('./locate.mjs');
    const image = parseImage(Buffer.concat(chunks));
    return analyze(image, { model });
  } finally {
    await handle.close();
  }
}

export { locateVision };
