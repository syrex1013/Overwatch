// Property/interior matching aggregation over embedding similarities.
// Feed it real cosine similarities (e.g. from pilot/encoders.py DINO/SigLIP
// embeddings compared against a licensed reference set); it invents none.

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) {
    throw new TypeError('cosineSimilarity needs two non-empty arrays of equal length.');
  }
  let dot = 0; let na = 0; let nb = 0;
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) throw new TypeError('Embedding entries must be finite numbers.');
    dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) throw new TypeError('Zero embedding has no cosine similarity.');
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));

/**
 * Aggregate room-level matches into property-level candidates.
 * rooms: [{room: 'kitchen'|'bathroom'|..., similarity, propertyId, referenceId?}]
 * when expectedRooms is supplied. Similarity stays a similarity: the
 * `confidence` label is qualitative, never a probability.
 */
export function rankProperties(rooms, options = {}) {
  const { expectedRooms = null, topK = 5 } = options;
  if (!Array.isArray(rooms)) throw new TypeError('rooms must be an array.');
  const byProperty = new Map();
  for (const room of rooms) {
    if (!room?.propertyId || typeof room.room !== 'string' || !Number.isFinite(room.similarity)) continue;
    const list = byProperty.get(room.propertyId) ?? [];
    // Keep only the best match per (property, room kind): other angles of the
    // same room must not inflate the score.
    const existing = list.findIndex((r) => r.room === room.room);
    if (existing === -1 || room.similarity > list[existing].similarity) {
      if (existing === -1) list.push(room); else list[existing] = room;
    }
    byProperty.set(room.propertyId, list);
  }
  const expected = Array.isArray(expectedRooms) ? expectedRooms.length : Number.isFinite(expectedRooms) ? expectedRooms : null;
  const ranked = [...byProperty.entries()].map(([propertyId, list]) => {
    const mean = list.reduce((s, r) => s + r.similarity, 0) / list.length;
    const coverage = expected ? clamp01(list.length / expected) : 1;
    const score = mean * (0.5 + 0.5 * coverage);
    const sorted = [...list].sort((x, y) => y.similarity - x.similarity);
    return {
      propertyId,
      similarity: Number(score.toFixed(4)),
      meanRoomSimilarity: Number(mean.toFixed(4)),
      roomCoverage: Number(coverage.toFixed(4)),
      rooms: sorted.map((r) => ({ room: r.room, similarity: Number(r.similarity.toFixed(4)), referenceId: r.referenceId ?? null })),
      confidence: score >= 0.5 ? 'high' : score >= 0.3 ? 'medium' : 'low',
    };
  }).sort((a, b) => b.similarity - a.similarity);
  return ranked.slice(0, Math.max(1, topK));
}

/** Best reference per query room from raw embeddings. */
export function matchRooms(queryEmbeddings, referenceEmbeddings) {
  // queryEmbeddings: [{room, embedding}], referenceEmbeddings: [{propertyId, room, embedding, referenceId?}]
  if (!Array.isArray(queryEmbeddings) || !Array.isArray(referenceEmbeddings)) throw new TypeError('matchRooms needs arrays.');
  const rooms = [];
  for (const query of queryEmbeddings) {
    let best = null;
    for (const ref of referenceEmbeddings) {
      if (ref.room !== query.room) continue;
      const similarity = cosineSimilarity(query.embedding, ref.embedding);
      if (!best || similarity > best.similarity) best = { propertyId: ref.propertyId, referenceId: ref.referenceId ?? null, room: query.room, similarity };
    }
    if (best) rooms.push(best);
  }
  return rooms;
}
