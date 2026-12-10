/**
 * Coarse-to-fine regional inference over similarity hits.
 * Clusters by geohash prefix, scores clusters, returns top-10 candidates.
 * Similarity (cosine) stays separate from calibratedProbability (logistic).
 */

import { encode, cellDiagonalMeters } from './geo-index.mjs';
import { haversine, validCoordinates } from './geo.mjs';

const DEFAULT_PRECISION = 4;
const MIN_PRECISION = 1;
const MAX_PRECISION = 7;
const MIN_RADIUS_METERS = 250;
const MIN_RADIUS_VERIFIED = 50;
const CONTRADICTION_RATIO = 0.8;
const NEAR_TOP_RATIO = 0.95;

/**
 * Logistic calibration. Raw cosine similarity is NOT a probability.
 *
 * Features:
 *   topSimilarity  — max cosine in the cluster
 *   nearTopCount   — similarities at >= 0.95 * top
 *   spreadMeters   — similarity-weighted RMS distance from centroid
 *
 *   z = -1.2 + 3.5*top + 0.35*ln(1+nearTopCount) - 0.15*min(spreadKm, 20)
 *   p = 1 / (1 + exp(-z))
 */
export function calibrateSimilarity({ topSimilarity, nearTopCount = 1, spreadMeters = 0 } = {}) {
  const top = clamp01(Number(topSimilarity) || 0);
  const count = Math.max(0, Number(nearTopCount) || 0);
  const spreadKm = Math.min(Math.max(0, Number(spreadMeters) || 0) / 1000, 20);
  const z = -1.2 + 3.5 * top + 0.35 * Math.log1p(count) - 0.15 * spreadKm;
  return 1 / (1 + Math.exp(-z));
}

/** Convenience: derive features from a similarity list + optional spread. */
export function calibrate(similarities, spreadMeters = 0) {
  if (!Array.isArray(similarities) || similarities.length === 0) {
    return calibrateSimilarity({ topSimilarity: 0, nearTopCount: 0, spreadMeters });
  }
  const values = similarities.map((value) => clamp01(Number(value) || 0));
  const topSimilarity = Math.max(...values);
  const nearTopCount = values.filter((value) => value >= NEAR_TOP_RATIO * topSimilarity).length;
  return calibrateSimilarity({ topSimilarity, nearTopCount, spreadMeters });
}

/**
 * Cluster hits by geohash at `options.precision` (default 4, clamped 1–7).
 * Returns up to 10 candidates ranked by cluster score.
 */
export function findRegion(hits, options = {}) {
  if (!Array.isArray(hits) || hits.length === 0) return [];

  const precision = clampPrecision(options.precision ?? DEFAULT_PRECISION);
  const usable = hits.filter((hit) =>
    hit && validCoordinates(hit.latitude, hit.longitude) && Number.isFinite(Number(hit.similarity)));
  if (!usable.length) return [];

  const clusters = new Map();
  for (const hit of usable) {
    const cell = encode(hit.latitude, hit.longitude, precision);
    let bucket = clusters.get(cell);
    if (!bucket) {
      bucket = [];
      clusters.set(cell, bucket);
    }
    bucket.push(hit);
  }

  const globalTop = Math.max(...usable.map((hit) => Number(hit.similarity)));
  const candidates = [];

  for (const [cell, members] of clusters) {
    const similarities = members.map((hit) => Number(hit.similarity));
    const maxSim = Math.max(...similarities);
    const meanSim = similarities.reduce((sum, value) => sum + value, 0) / similarities.length;
    const weightSum = similarities.reduce((sum, value) => sum + Math.max(value, 0), 0) || members.length;

    let latitude = 0;
    let longitude = 0;
    for (let index = 0; index < members.length; index++) {
      const weight = Math.max(similarities[index], 0) || (1 / members.length);
      latitude += members[index].latitude * weight;
      longitude += members[index].longitude * weight;
    }
    latitude /= weightSum;
    longitude /= weightSum;

    let weightedSq = 0;
    for (let index = 0; index < members.length; index++) {
      const weight = Math.max(similarities[index], 0) || (1 / members.length);
      const distance = haversine(
        { latitude, longitude },
        { latitude: members[index].latitude, longitude: members[index].longitude },
      );
      weightedSq += weight * distance * distance;
    }
    const spreadMeters = Math.sqrt(weightedSq / weightSum);
    const diagonal = cellDiagonalMeters(cell);
    const verified = members.some(isVerifiedHint);
    const minRadius = verified ? MIN_RADIUS_VERIFIED : MIN_RADIUS_METERS;
    const radiusMeters = Math.min(diagonal, Math.max(minRadius, Math.round(spreadMeters * 2)));

    const calibratedProbability = calibrate(similarities, spreadMeters);
    const score = maxSim * Math.log1p(members.length) + meanSim;

    candidates.push({
      latitude,
      longitude,
      place: modal(members, 'place'),
      country: modal(members, 'country'),
      city: modal(members, 'city'),
      similarity: { max: maxSim, mean: meanSim },
      confidence: confidenceLabel(calibratedProbability),
      calibratedProbability,
      radiusMeters,
      cell,
      hitCount: members.length,
      supportingEvidence: members,
      contradictoryEvidence: [],
      _score: score,
      _maxSim: maxSim,
    });
  }

  candidates.sort((left, right) => right._score - left._score || right._maxSim - left._maxSim);
  const top = candidates.slice(0, 10);

  if (top.length) {
    const lead = top[0];
    const threshold = CONTRADICTION_RATIO * lead._maxSim;
    const leadMembers = new Set(lead.supportingEvidence);
    lead.contradictoryEvidence = usable.filter(
      (hit) => !leadMembers.has(hit) && Number(hit.similarity) >= threshold,
    );
  }

  return top.map(({ _score, _maxSim, ...candidate }) => candidate);
}

function clampPrecision(value) {
  const precision = Math.trunc(Number(value));
  if (!Number.isFinite(precision)) return DEFAULT_PRECISION;
  return Math.min(MAX_PRECISION, Math.max(MIN_PRECISION, precision));
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function confidenceLabel(probability) {
  if (probability >= 0.7) return 'high';
  if (probability >= 0.4) return 'medium';
  return 'low';
}

function isVerifiedHint(hit) {
  return Boolean(
    hit.verified
    || hit.exact
    || hit.source === 'verified'
    || hit.source === 'reference'
    || hit.granularity === 'landmark',
  );
}

function modal(members, key) {
  const counts = new Map();
  for (const member of members) {
    const value = member[key];
    if (value == null || value === '') continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  let best = null;
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}
