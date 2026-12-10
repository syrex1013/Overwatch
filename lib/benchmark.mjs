/**
 * Offline evaluation helpers for geolocation, retrieval, and authenticity.
 * Rates are null when the denominator is zero. Missing coords count as failures.
 */

import { haversine, validCoordinates } from './geo.mjs';

/**
 * results: [{predicted: {latitude, longitude, country?, city?} | null, truth: {latitude, longitude, country?, city?}}]
 * Missing / invalid predicted coords are failures (infinite error for rate tallies).
 */
export function evaluateGeolocation(results) {
  if (!Array.isArray(results)) throw new TypeError('evaluateGeolocation needs an array.');
  const count = results.length;
  if (count === 0) {
    return {
      count: 0,
      top1: null,
      top5: null,
      medianErrorKm: null,
      meanErrorKm: null,
      within1km: null,
      within10km: null,
      countryAccuracy: null,
      cityAccuracy: null,
    };
  }

  const errorsKm = [];
  let within1 = 0;
  let within10 = 0;
  let top1 = 0;
  let top5 = 0;
  let countryHits = 0;
  let countryTotal = 0;
  let cityHits = 0;
  let cityTotal = 0;

  for (const row of results) {
    const truth = row?.truth ?? {};
    const predicted = row?.predicted;
    const rank = Number(row?.rank);
    const hasTruth = validCoordinates(truth.latitude, truth.longitude);
    const hasPred = predicted && validCoordinates(predicted.latitude, predicted.longitude);

    let errorKm = Infinity;
    if (hasTruth && hasPred) {
      errorKm = haversine(predicted, truth) / 1000;
    }
    errorsKm.push(errorKm);
    if (errorKm <= 1) within1++;
    if (errorKm <= 10) within10++;
    // top1 / top5: when rank is supplied, use it; otherwise treat a finite pin as top-1 hit
    if (Number.isFinite(rank)) {
      if (rank === 1 && errorKm <= 10) top1++;
      if (rank <= 5 && errorKm <= 10) top5++;
    } else if (errorKm <= 10) {
      top1++;
      top5++;
    }

    if (truth.country != null && truth.country !== '') {
      countryTotal++;
      if (predicted && normalizeLabel(predicted.country) === normalizeLabel(truth.country)) countryHits++;
    }
    if (truth.city != null && truth.city !== '') {
      cityTotal++;
      if (predicted && normalizeLabel(predicted.city) === normalizeLabel(truth.city)) cityHits++;
    }
  }

  const finite = errorsKm.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  return {
    count,
    top1: top1 / count,
    top5: top5 / count,
    medianErrorKm: finite.length ? median(finite) : null,
    meanErrorKm: finite.length ? finite.reduce((sum, value) => sum + value, 0) / finite.length : null,
    within1km: within1 / count,
    within10km: within10 / count,
    countryAccuracy: countryTotal ? countryHits / countryTotal : null,
    cityAccuracy: cityTotal ? cityHits / cityTotal : null,
  };
}

/**
 * ranks: array of 1-based ranks of the first relevant item (null/undefined/Infinity = miss).
 */
export function evaluateRetrieval(ranks) {
  if (!Array.isArray(ranks)) throw new TypeError('evaluateRetrieval needs an array.');
  const count = ranks.length;
  if (count === 0) {
    return { recallAt1: null, recallAt5: null, recallAt10: null, mrr: null };
  }

  let at1 = 0;
  let at5 = 0;
  let at10 = 0;
  let mrrSum = 0;
  for (const rank of ranks) {
    const value = Number(rank);
    if (!Number.isFinite(value) || value < 1) continue;
    if (value <= 1) at1++;
    if (value <= 5) at5++;
    if (value <= 10) at10++;
    mrrSum += 1 / value;
  }
  return {
    recallAt1: at1 / count,
    recallAt5: at5 / count,
    recallAt10: at10 / count,
    mrr: mrrSum / count,
  };
}

/**
 * items: [{label: boolean|0|1, predicted: boolean|0|1}]
 * Positive class = authentic / genuine (label true).
 * precision, recall, fpr, fnr are null when their denominator is 0.
 */
export function evaluateAuthenticity(items) {
  if (!Array.isArray(items)) throw new TypeError('evaluateAuthenticity needs an array.');
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;

  for (const item of items) {
    const label = toBool(item?.label);
    const predicted = toBool(item?.predicted);
    if (label && predicted) tp++;
    else if (!label && predicted) fp++;
    else if (!label && !predicted) tn++;
    else fn++;
  }

  const precisionDen = tp + fp;
  const recallDen = tp + fn;
  const fprDen = fp + tn;
  const fnrDen = fn + tp;

  return {
    precision: precisionDen ? tp / precisionDen : null,
    recall: recallDen ? tp / recallDen : null,
    fpr: fprDen ? fp / fprDen : null,
    fnr: fnrDen ? fn / fnrDen : null,
    tp,
    fp,
    tn,
    fn,
  };
}

function toBool(value) {
  return value === true || value === 1 || value === '1';
}

function normalizeLabel(value) {
  return String(value).trim().toLowerCase();
}

function median(sorted) {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
