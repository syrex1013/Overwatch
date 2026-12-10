# Implementation roadmap

Phased plan aligned with `IMPLEMENT.md` §16. Status labels: **implemented** / **partial** / **deferred**. Honest against the tree at write time. Do not force Raven modules that add no value to ImageOSINT.

Companion docs: `docs/ARCHITECTURE_AUDIT.md`, `docs/MODEL_SELECTION.md`.

## Phase 1 — Repository audit and architecture improvements

**Status: implemented (this docs slice)**

- [x] Inspect architecture, languages, UI/API, storage, models, pipeline, integrations
- [x] `docs/ARCHITECTURE_AUDIT.md`
- [x] `docs/IMPLEMENTATION_ROADMAP.md`
- [x] `docs/MODEL_SELECTION.md`
- [ ] Wire audit findings into code only where later phases require it (out of scope for DocsAudit)

Preserve product name ImageOSINT. No ThreatEye / Raven branding.

## Phase 2 — Vision encoder and embedding infrastructure

**Status: partial**

| Item | Status | Notes |
|---|---|---|
| CosPlace embed + batch MPS | **implemented** | `pilot/match.py` `embedder`, `batch_embedder` |
| DINOv2-small embed + batch | **implemented** | `dino_embedder`, `batch_dino_embedder`; `sync.py --dino` |
| Shared encoder façade | **implemented** | `pilot/encoders.py` CosPlace/DINOv2/SigLIP lazy, MPS/CPU, sha256 cache |
| SigLIP behind same interface | **partial** | interface landed; weights not downloaded by default |
| CLIP as primary | **deferred** | weaker fit for place retrieval than CosPlace |
| FAISS / external vector DB | **deferred** | npz brute-force OK until indexes outgrow local cosine |

## Phase 3 — Geographic inference and Find Region

**Status: partial**

| Item | Status | Notes |
|---|---|---|
| Vision country/region/city candidates | **partial** | `lib/locate.mjs` / `lib/vision.mjs` |
| Hierarchical geo classification | **implemented** | `lib/geo-index.mjs` geohash hierarchy + `lib/region.mjs` |
| H3 / S2 indexing | **deferred** | geohash used; no new dep |
| Top-10 region API with radius + contradictions | **implemented** | `findRegion`; wired as `report.regionCandidates` |
| Confidence calibration | **implemented** | logistic `calibrateSimilarity`; similarity kept separate from probability |

## Phase 4 — Visual reference retrieval and Find Street

**Status: partial**

| Item | Status | Notes |
|---|---|---|
| City gallery sync | **implemented** | `pilot/sync.py` Commons / Panoramax / Mapillary / KartaView |
| Gallery retrieval + LightGlue verify | **implemented** | `gallery_request`, `lib/gallery.mjs` |
| On-demand Commons/Panoramax verify | **implemented** | `lib/reference.mjs` + `verify_request` |
| Lublin landmark short-circuit | **implemented** | `lib/lublin.mjs` |
| Dedicated Find Street stage API | **deferred** | fold into cascade rather than rename product |
| Cross-view / Street View index | **partial** | tooling in `pilot/streetview.py` / `google_fetch.py` (other owners); not wired as cascade stage here |

## Phase 5 — Evidence intelligence and fusion

**Status: partial**

| Item | Status | Notes |
|---|---|---|
| Stage cascade + gallery/vision arbitrate | **implemented** | `analyze()` |
| EXIF GPS | **partial** | GPS only; no camera/lens/software tags |
| OCR + stamp coords | **implemented** | macOS Vision / tesseract; `parseStamp` |
| Shadow / sun consistency | **partial** | `lib/shadow.mjs` math; not in cascade UI |
| Unified evidence graph / weighting | **implemented** | `lib/evidence.mjs` duplicates/contradictions/`fuseCandidates` |
| Object detection / vegetation classifiers | **deferred** | no YOLO in deps |
| Perceptual hash / duplicate detect | **deferred** | |

## Phase 6 — Property and vehicle recognition

**Status: partial**

| Item | Status | Notes |
|---|---|---|
| Property aggregation API | **partial** | `rankProperties`, `matchRooms` — need real embeddings + licensed refs |
| Vehicle ranking API | **partial** | `rankVehicles` — need encoder + catalog |
| Encoder crop path | **implemented** | `pilot/encoders.py` embed CLI; catalogs still caller-supplied |
| Ownership inference | **deferred forever** | explicitly out of scope |

## Phase 7 — Image authenticity

**Status: partial**

| Item | Status | Notes |
|---|---|---|
| Forensic signals module | **implemented** | `pilot/forensics.py` + `lib/forensics.mjs`, opt-in `--forensics` |
| AI-gen / splice detectors | **deferred** | ELA/double-JPEG/FFT/noise are heuristics only, never proof |
| Treat auto result as proof | **never** | policy in IMPLEMENT.md §7 |

## Phase 8 — UI and investigation workflow

**Status: partial**

| Item | Status | Notes |
|---|---|---|
| Locate workspace + candidate map | **implemented** | `web/` |
| Coverage tab | **implemented** | |
| Side-by-side reference compare | **partial** | reference image shown when present |
| Evidence panels / confidence labels | **partial** | clues + qualitative confidence |
| Case management / timeline / evidence graph | **deferred** | integrate into existing UI only if needed |
| MapLibre GL | **deferred** | canvas atlas sufficient for now |

## Phase 9 — Benchmarking, optimization, deployment

**Status: partial**

| Item | Status | Notes |
|---|---|---|
| Lublin landmark benchmark | **implemented** | `pilot/benchmark.mjs`, `pilot/lublin/BENCHMARK.md` |
| City gallery benchmark harness | **partial** | `pilot/city-benchmark.mjs` |
| Shared `lib/benchmark.mjs` metrics helpers | **implemented** | geolocation/retrieval/authenticity metrics |
| Invented accuracy claims | **forbidden** | |
| MPS batching / embedding cache | **implemented** | pilot + `encoders.py` cache; Node still spawns cold Python |
| Auth / rate limits / audit / retention | **partial** | loopback + CSP + size limits; `lib/audit.mjs` hash-chained log opt-in via `IMAGEOSINT_AUDIT_LOG` |

## Priority order (value to existing product)

1. Finish encoder façade + keep CosPlace+DINOv2 (`encoders.py`) without breaking gallery/Lublin paths.
2. Geo-index / region helpers only if they shrink search for street retrieval.
3. Wire property/vehicle ranking to real embeddings once licensed catalogs exist.
4. Evidence fusion module that consumes existing stage outputs (no mock scores).
5. Forensics as additive signals, never definitive.
6. Benchmark helpers that re-use measured Lublin/city scripts.
7. UI case features last — current locate/coverage already serves the core workflow.

## Sibling deliverables checklist

Re-check before claiming done:

- `lib/geo-index.mjs` — implemented
- `lib/region.mjs` — implemented
- `lib/evidence.mjs` — implemented
- `lib/benchmark.mjs` — implemented
- `pilot/encoders.py` — implemented
- `pilot/forensics.py` — implemented
