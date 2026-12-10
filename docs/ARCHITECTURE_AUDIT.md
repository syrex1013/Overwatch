# Architecture audit

Private ImageOSINT workspace audit against `IMPLEMENT.md` §§2–15. Snapshot at write time. No branding change. Similarity scores are not calibrated probabilities.

## 1. Architecture

Local-first geolocation cascade. Node.js orchestrates stages; Python pilot handles embeddings and local feature matching.

```
image (CLI / web)
  └─ lib/analysis.mjs analyze() / analyzeLublin()
       ├─ lib/lublin.mjs → pilot/match.py query (CosPlace + ALIKED/LightGlue)
       ├─ lib/exif.mjs parseExifGps
       ├─ lib/ocr.mjs + lib/stamp.mjs
       ├─ lib/gallery.mjs → pilot/match.py gallery
       ├─ lib/vision.mjs → lib/locate.mjs → OMP free VLMs
       ├─ lib/geo.mjs Nominatim reverse/forward geocode
       └─ lib/reference.mjs Commons/Panoramax → pilot/match.py verify
```

Entry points:

| Surface | File | Role |
|---|---|---|
| CLI | `imageosint.mjs` | `analyze`, `--lublin`, `--model`, `--json` |
| Web server | `web.mjs` `createWorkspace()` | loopback HTTP, CSP, `/api/*` |
| UI | `web/index.html`, `web/app.js`, `web/coverage.js` | locate + coverage tabs |
| Pilot | `pilot/match.py`, `pilot/sync.py` | index/query/verify/gallery; city sync |

Core report shape from `analyze()`: `model`, `clues`, `candidates[]`, `uncertainty`, `stages[]`. Candidates may carry `latitude`, `longitude`, `radius`, `source` (`reference` / `exif` / `stamp` / `gallery` / vision), optional `reference` attribution.

## 2. Languages and frameworks

| Layer | Stack |
|---|---|
| Runtime | Node.js `>=22` (`package.json` engines). ESM `.mjs`. **No npm dependencies.** |
| Tests | `node --test` (`npm test`) |
| Pilot | Python 3.13 via `uv` / `.venv`; `pilot/requirements.txt`: torch, torchvision, transformers, opencv-python, numpy, LightGlue (git pin) |
| OCR helper | `pilot/ocr.swift` compiled with `swiftc` on Darwin; tesseract fallback elsewhere (`lib/ocr.mjs`) |
| LLM bridge | Oh My Pi (OMP) CLI; `lib/omp.yml` disables OMP retries/fallback so ImageOSINT owns the pool |

## 3. Frontend and backend

**Backend:** plain `node:http` in `web.mjs` (not FastAPI / Express). Binds `127.0.0.1`. Host/origin checks. One-at-a-time analysis lock (`409` if busy).

**APIs:**

| Method | Path | Handler |
|---|---|---|
| `POST` | `/api/locate` | `analyze(image)` |
| `POST` | `/api/locate?mode=lublin` | `analyzeLublin(image)` |
| `GET` | `/api/coverage` | `getCoverage()` from `lib/coverage.mjs` |
| `GET` | `/api/reference?id=` | proxied remote reference bytes |
| `GET` | `/gallery/<slug>/<file>` | local gallery JPEG/PNG/WebP |
| static | `/`, `/assets/*`, Lublin reference paths | workspace assets |

**Frontend:** vanilla JS modules. Locate tab: dropzone, analyze, clues, candidate list, earth atlas + canvas candidate map (`web/candidate-map.js`). Coverage tab: gallery/catalog/road summary + density canvas (`web/coverage-map.js`). No MapLibre. No case/investigation store.

## 4. Database and storage

**No database.** No PostGIS / Qdrant / pgvector / FAISS service.

| Store | Path | Contents |
|---|---|---|
| Lublin index | `.pilot-cache/lublin.npz` | CosPlace vectors + ALIKED features |
| CosPlace / ALIKED / LightGlue weights | `.pilot-cache/resnet18_512_cosplace.pth`, `.pilot-cache/torch/checkpoints/*` | SHA-256 checked in `fetch_weights()` |
| DINOv2 cache | `.pilot-cache/models` (transformers) | when `--dino` / gallery fusion |
| City galleries | `.pilot-cache/cities/<slug>.npz` (+ image dirs, JSONL catalogs) | CosPlace (+ optional `dino_vectors`) |
| Staging | `.pilot-cache/cities/staging/` | not auto-searched |
| OCR binary | `.pilot-cache/ocr` | compiled Swift helper |

`.pilot-cache/` is local and uncommitted. Galleries degrade gracefully when empty.

## 5. ML models present

| Model | Where | Use |
|---|---|---|
| CosPlace ResNet18-512 | `pilot/match.py` `embedder` / `batch_embedder` | place retrieval for Lublin + city galleries |
| DINOv2-small (`facebook/dinov2-small`, rev `ed25f3a…`) | `dino_embedder` / `batch_dino_embedder`; optional in `sync.py --dino` | generic CLS embedding; fused rank prior in modern/lublin gallery mode |
| ALIKED + LightGlue | `local_models()`, `verify()` | geometric confirmation / RANSAC inliers |
| Free VLMs via OMP | `lib/vision.mjs` `visionModels` | scene reasoning when local stages miss |

Device: `embedding_device()` prefers MPS, else CPU. Measured embed rates and city-scale recall notes live in `pilot/lublin/street-level-recall.md` and `pilot/lublin/BENCHMARK.md` — do not invent new accuracy figures.

Not present in-repo: SigLIP, CLIP, YOLO, PaddleOCR, FAISS/H3/S2 libraries.

## 6. Geolocation pipeline stages

Order in `lib/analysis.mjs` `analyze()` (early return on strong hits):

1. **lublin** — `findReference` / CosPlace + geometry
2. **exif** — JPEG GPS IFD only (`parseExifGps`)
3. **text** / **stamp** — OCR then `parseStamp`
4. **gallery** — city npz search; verified match returns; else weak/cluster may continue
5. **vision** (+ **models** fallback, **geocode** for named places without coords)
6. **arbitrate** — gallery cluster may lead when vision is country-level or contradicts by >50 km
7. **plausibility** — reverse-geocode miss downgrades confidence
8. **references** / **verify** — Commons + Panoramax near tight pins; ALIKED/LightGlue upgrade

Qualitative confidence labels (`high` / `medium` / `low`) only. Explicit floors: gallery similarity `0.35`; cluster floors `0.24` / mean `0.22` / 5 members / 300 m spread.

## 7. External integrations

| Integration | Module | Notes |
|---|---|---|
| Nominatim | `lib/geo.mjs` | reverse + search; User-Agent `ImageOSINT/0.1` |
| Wikimedia Commons | `lib/reference.mjs`, `pilot/sync.py` | geotagged refs; load shedding possible |
| Panoramax | same | street-level; coverage uneven |
| Mapillary | `pilot/sync.py` | needs `MAPILLARY_TOKEN` |
| KartaView | `pilot/sync.py` | sync source |
| OMP providers | `lib/locate.mjs` | free `:free` vision models |
| Google Street View tooling | `pilot/streetview.py`, `pilot/google_fetch.py` | owned by other workstreams; read-only here |

`IMAGEOSINT_OFFLINE=1` skips network enrichment (tests rely on this).

## 8. UI workflows

1. Drop/choose image → optional **Lublin only** → **Analyze image** → ranked candidates, clues, uncertainty, stage list, map pin / radius.
2. **Try the Lublin example** loads recorded match without OMP.
3. **Data coverage** tab (`#coverage`) from `GET /api/coverage`: landmarks, galleries, catalogs, road-proximity report.

Missing vs `IMPLEMENT.md` §13: evidence graph, case timeline, investigation history, MapLibre explorer, multi-image case workspace.

## 9. Bottlenecks

- Cold Python + model load on each `execFile` into `match.py` (gallery / verify / query).
- Free VLM quotas and timeouts (`lib/vision.mjs` pool budget ~220 s).
- Large city indexes: brute-force cosine over npz (no FAISS); city-scale query times documented in `street-level-recall.md`.
- Commons rate limits during sync.
- Single concurrent analysis on the web server.
- Loading CosPlace and DINOv2 together increases memory; sync batches help but both can reside on MPS.

## 10. Incomplete / missing vs `IMPLEMENT.md` §§2–15

| § | Topic | Status in tree |
|---|---|---|
| 2 | Raven-class geo engine | **Partial** — cascade + CosPlace/DINO + geometry; no H3/S2 hierarchy, no calibrated confidence |
| 3 | Find Region | **Missing** as product API — vision may return region/country granularity only |
| 4 | Find Street | **Partial** — galleries + verify; not a dedicated second-stage product |
| 5 | Property / interior | **Partial** — `lib/property.mjs` aggregation only; no encoder/dataset wiring |
| 6 | Vehicle ID | **Partial** — `lib/vehicle.mjs` ranking only; no recognition model |
| 7 | Forensics | **Missing** — no authenticity subsystem yet |
| 8 | Evidence intelligence | **Partial** — EXIF GPS, OCR, shadow math (`lib/shadow.mjs`); no object detect, pHash, full EXIF |
| 9 | Multi-model fusion | **Partial** — stage cascade + gallery/vision arbitrate; no unified evidence graph/weights |
| 10 | Investigation / cases | **Missing** |
| 11 | Stack evaluation | **Documented here** — keep Node+PyTorch; defer PostGIS/MapLibre/FAISS unless needed |
| 12 | Perf / MPS | **Partial** — MPS batch embedders exist; process-per-call overhead remains |
| 13 | UI upgrades | **Partial** — solid locate/coverage; no case UX |
| 14 | Benchmarking | **Partial** — Lublin pilot + city-benchmark scripts; no full framework |
| 15 | Security / governance | **Partial** — loopback, CSP, size limits, path checks; no auth/rate-limit/audit log/retention |

## 11. Sibling modules (existence check at write time)

| Path | Status |
|---|---|
| `lib/geo-index.mjs` | **Implemented** — geohash encode/decode/neighbors/hierarchy |
| `lib/region.mjs` | **Implemented** — `findRegion` top-10 coarse-to-fine, wired as `report.regionCandidates` in `lib/analysis.mjs` gallery stage |
| `lib/evidence.mjs` | **Implemented** — duplicates, contradictions, `fuseCandidates` with traceability |
| `lib/benchmark.mjs` | **Implemented** — geolocation/retrieval/authenticity metrics, null on zero denominator |
| `pilot/encoders.py` | **Implemented** — CosPlace/DINOv2/SigLIP lazy embedders, MPS/CPU, sha256 cache |
| `pilot/forensics.py` | **Implemented** — ELA/double-JPEG/FFT/metadata/noise signals; JS wrapper `lib/forensics.mjs`, opt-in `--forensics` |

Present related scaffolding: `lib/property.mjs`, `lib/vehicle.mjs`, `lib/shadow.mjs` + `test/property-vehicle-shadow.test.mjs`.

## 12. Tests baseline

`npm test` runs `node --test`. Documented project baseline: **39 pass**. Suites under `test/`: analysis, coverage, exif, locate, stamp, vision, web, property-vehicle-shadow; Python helpers `test_google_fetch.py`, `test_mapillary_sync.py`.
