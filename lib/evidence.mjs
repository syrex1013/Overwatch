/**
 * Evidence collection, duplicate / contradiction detection, and candidate fusion.
 * Pure and deterministic. Similarity scores stay separate from confidence.
 */

import { haversine, validCoordinates } from './geo.mjs';

const DUPLICATE_METERS = 50;
const DUPLICATE_SIMILARITY_DELTA = 0.01;
const CONTRADICTION_METERS = 500_000;

/**
 * Normalize and validate evidence records.
 * Shape: {id, kind, source, weight?, latitude?, longitude?, similarity?, summary}
 */
export function collectEvidence(items) {
  if (!Array.isArray(items)) throw new TypeError('collectEvidence needs an array.');
  return items.map((item, index) => normalizeEvidence(item, index));
}

function normalizeEvidence(item, index) {
  if (!item || typeof item !== 'object') {
    throw new TypeError(`Evidence at index ${index} must be an object.`);
  }
  const id = item.id == null ? `evidence-${index}` : String(item.id);
  const kind = requireString(item.kind, 'kind', index);
  const source = requireString(item.source, 'source', index);
  const weight = item.weight == null ? 1 : Number(item.weight);
  if (!Number.isFinite(weight) || weight < 0) {
    throw new RangeError(`Evidence ${id} weight must be a non-negative finite number.`);
  }
  const latitude = item.latitude == null ? undefined : Number(item.latitude);
  const longitude = item.longitude == null ? undefined : Number(item.longitude);
  if (latitude != null || longitude != null) {
    if (!validCoordinates(latitude, longitude)) {
      throw new TypeError(`Evidence ${id} has invalid coordinates.`);
    }
  }
  const similarity = item.similarity == null ? undefined : Number(item.similarity);
  if (similarity != null && !Number.isFinite(similarity)) {
    throw new TypeError(`Evidence ${id} similarity must be finite.`);
  }
  const summary = item.summary == null ? undefined : String(item.summary);
  return {
    id,
    kind,
    source,
    weight,
    ...(latitude != null ? { latitude, longitude } : {}),
    ...(similarity != null ? { similarity } : {}),
    ...(summary != null ? { summary } : {}),
  };
}

function requireString(value, field, index) {
  if (typeof value !== 'string' || !value) {
    throw new TypeError(`Evidence at index ${index} needs a non-empty ${field} string.`);
  }
  return value;
}

/**
 * Group near-identical signals (same kind+source, coords within 50 m,
 * similarity within 0.01). Keep the max-weight member; tag others with duplicateOf.
 */
export function detectDuplicates(evidences) {
  const list = collectEvidence(evidences);
  const kept = [];
  const duplicates = [];

  for (const item of list) {
    const match = kept.find((candidate) => isNearDuplicate(candidate, item));
    if (!match) {
      kept.push({ ...item });
      continue;
    }
    if (item.weight > match.weight) {
      const demoted = { ...match, duplicateOf: item.id };
      duplicates.push(demoted);
      const index = kept.indexOf(match);
      kept[index] = { ...item };
    } else {
      duplicates.push({ ...item, duplicateOf: match.id });
    }
  }

  return { unique: kept, duplicates, groups: kept.length };
}

function isNearDuplicate(left, right) {
  if (left.kind !== right.kind || left.source !== right.source) return false;
  const leftSim = left.similarity ?? 0;
  const rightSim = right.similarity ?? 0;
  if (Math.abs(leftSim - rightSim) > DUPLICATE_SIMILARITY_DELTA) return false;
  const leftHas = left.latitude != null && left.longitude != null;
  const rightHas = right.latitude != null && right.longitude != null;
  if (!leftHas && !rightHas) return true;
  if (!leftHas || !rightHas) return false;
  return haversine(left, right) <= DUPLICATE_METERS;
}

/**
 * Pairs more than 500 km apart with both weights > 0.
 */
export function detectContradictions(evidences) {
  const list = collectEvidence(evidences).filter(
    (item) => item.weight > 0 && item.latitude != null && item.longitude != null,
  );
  const pairs = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const distance = haversine(list[i], list[j]);
      if (distance > CONTRADICTION_METERS) {
        pairs.push({
          left: list[i].id,
          right: list[j].id,
          distanceMeters: distance,
        });
      }
    }
  }
  return pairs;
}

/**
 * Rerank candidates with a weighted normalized evidence sum.
 * Keeps similarityScore separate from confidence.
 * Attaches evidenceIds for traceability; uncertainty from spread + contradictions.
 */
export function fuseCandidates(candidates, evidences) {
  if (!Array.isArray(candidates)) throw new TypeError('fuseCandidates needs candidates array.');
  const list = collectEvidence(evidences ?? []);
  const { unique } = detectDuplicates(list);
  const contradictions = detectContradictions(unique);
  const contradictionIds = new Set(contradictions.flatMap((pair) => [pair.left, pair.right]));
  const weightTotal = unique.reduce((sum, item) => sum + item.weight, 0) || 1;

  const fused = candidates.map((candidate, index) => {
    if (!candidate || typeof candidate !== 'object') {
      throw new TypeError(`Candidate at index ${index} must be an object.`);
    }
    const linked = selectEvidence(candidate, unique);
    const evidenceIds = linked.map((item) => item.id);
    const weightSum = linked.reduce((sum, item) => sum + item.weight, 0);
    const evidenceScore = weightSum / weightTotal;
    const similarityScore = Number.isFinite(Number(candidate.similarity))
      ? Number(candidate.similarity)
      : Number(candidate.similarityScore) || 0;
    const contradictionCount = evidenceIds.filter((id) => contradictionIds.has(id)).length
      + (Array.isArray(candidate.contradictoryEvidence) ? candidate.contradictoryEvidence.length : 0);
    const spreadMeters = Number(candidate.radiusMeters ?? candidate.spreadMeters ?? candidate.spread) || 0;
    const uncertainty = Math.min(
      1,
      spreadMeters / 10_000 + 0.15 * contradictionCount,
    );
    const confidence = clamp01(evidenceScore * (1 - 0.5 * uncertainty));
    const score = clamp01(0.55 * evidenceScore + 0.45 * clamp01(similarityScore));

    return {
      ...candidate,
      score,
      similarityScore,
      confidence,
      uncertainty,
      evidenceIds,
      contradictionCount,
    };
  });

  fused.sort((left, right) => right.score - left.score || right.confidence - left.confidence);
  return fused;
}

function selectEvidence(candidate, evidences) {
  if (Array.isArray(candidate.evidenceIds) && candidate.evidenceIds.length) {
    const wanted = new Set(candidate.evidenceIds.map(String));
    return evidences.filter((item) => wanted.has(item.id));
  }
  if (candidate.latitude == null || candidate.longitude == null) return evidences;
  if (!validCoordinates(candidate.latitude, candidate.longitude)) return evidences;
  const radius = Number(candidate.radiusMeters) || 5_000;
  return evidences.filter((item) => {
    if (item.latitude == null || item.longitude == null) return true;
    return haversine(candidate, item) <= radius;
  });
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}
