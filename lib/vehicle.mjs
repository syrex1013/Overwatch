// Vehicle candidate ranking over embedding similarities to a reference
// catalog. Caller supplies similarities from a real encoder (pilot/encoders.py)
// against licensed/reference vehicle imagery; this module only aggregates
// and reports uncertainty. It never infers ownership.

/**
 * candidates: [{make, model, yearFrom, yearTo, bodyType, similarity}]
 * Returns ranked, de-duplicated candidates with a margin-based uncertainty:
 * when the runner-up is close, the top label is not trustworthy.
 */
export function rankVehicles(candidates, options = {}) {
  const { topK = 5 } = options;
  if (!Array.isArray(candidates)) throw new TypeError('candidates must be an array.');
  const byKey = new Map();
  for (const c of candidates) {
    if (!c?.make || !c?.model || !Number.isFinite(c.similarity)) continue;
    const key = `${c.make}|${c.model}|${c.yearFrom ?? ''}-${c.yearTo ?? ''}|${c.bodyType ?? ''}`;
    const prev = byKey.get(key);
    if (!prev || c.similarity > prev.similarity) byKey.set(key, c);
  }
  const ranked = [...byKey.values()]
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, Math.max(1, topK));
  return ranked.map((c, i) => {
    const runnerUp = ranked[i + 1]?.similarity ?? null;
    const margin = runnerUp == null ? null : Number((c.similarity - runnerUp).toFixed(4));
    return {
      make: c.make,
      model: c.model,
      yearFrom: c.yearFrom ?? null,
      yearTo: c.yearTo ?? null,
      bodyType: c.bodyType ?? null,
      similarity: Number(c.similarity.toFixed(4)),
      margin,
      uncertainty: margin == null ? 'no runner-up in catalog' : margin < 0.02 ? 'close call — runner-up nearly as similar' : margin < 0.05 ? 'moderate — visually similar alternative exists' : 'clear leader in this catalog',
      confidence: margin != null && margin < 0.02 ? 'low' : c.similarity >= 0.5 ? 'medium' : 'low',
    };
  });
}
