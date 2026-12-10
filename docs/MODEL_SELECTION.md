# Model selection

Compare encoders for ImageOSINT tasks. No invented ImageOSINT benchmarks. Where local measurements exist, cite `pilot/lublin/BENCHMARK.md` and `pilot/lublin/street-level-recall.md` only.

Recommendation up front: **keep CosPlace + DINOv2 as the shipped pair.** Add **SigLIP optional** behind the same embedder interface (`pilot/encoders.py` when landed). Do not replace CosPlace with CLIP/SigLIP for street-level place retrieval.

## Tasks

| Code | Task |
|---|---|
| (a) | Place retrieval against geotagged street/landmark galleries |
| (b) | Generic visual embedding (rerank prior, room/crop similarity, open descriptors) |
| (c) | Vehicle / property crops (narrow FOV, objects/interiors) |

## Criteria

1. **Task fit** — trained for geo vs generic vs image-text.
2. **License** — redistributable weights for a private local tool.
3. **Size / RAM** — Apple Silicon laptop; avoid loading many large models at once.
4. **MPS** — PyTorch MPS path already used in `embedding_device()`.
5. **Integration cost** — already in `pilot/match.py` / `sync.py` vs new download + API surface.
6. **Honesty** — cosine similarity stays similarity; never label it calibrated probability.

## Candidates

### CosPlace (ResNet18 → 512-d)

| | |
|---|---|
| Role today | Primary gallery / Lublin retrieval (`embedder`, `batch_embedder`) |
| Weights | `.pilot-cache/resnet18_512_cosplace.pth` from [CosPlace v1.0 release](https://github.com/gmberton/CosPlace/releases/download/v1.0/ResNet18_512_cosplace.pth); SHA-256 pinned in `MODEL_FILES` |
| Code license | MIT ([gmberton/CosPlace LICENSE](https://github.com/gmberton/CosPlace/blob/main/LICENSE)) |
| Size | Compact ResNet18 backbone + 512-d descriptor; small enough for simultaneous ALIKED use |
| MPS | Yes — `batch_embedder` moves backbone to MPS |
| (a) Place | **Best fit among options** — trained for visual geo-localization |
| (b) Generic | Weak — place-tuned, not a general semantic embedding |
| (c) Crops | Weak — expects street-level scenes, not tight vehicle/interior crops |

Download: `npm run pilot:index` / `fetch_weights()` (also pulls ALIKED + LightGlue checkpoints with checksums).

### DINOv2-small (`facebook/dinov2-small`)

| | |
|---|---|
| Role today | Optional gallery vectors (`--dino`); CLS fusion in modern/lublin gallery mode; `dino_embedder` / `batch_dino_embedder` |
| Hub | [facebook/dinov2-small](https://huggingface.co/facebook/dinov2-small); revision pinned `DINO_REVISION = ed25f3a31f01632728cabb09d1542f84ab7b0056` |
| License | Apache-2.0 (model card / Hub) |
| Size | ViT-S/14, ~22.1M parameters (Hub safetensors metadata); CLS dim **384** |
| MPS | Yes — batch path; street-level-recall notes fp16 autocast on MPS for speed with near-identical cosine vs fp32 |
| (a) Place | Useful as **rank prior / fusion**, not solo place expert (city-scale notes in street-level-recall.md) |
| (b) Generic | **Strong** — self-supervised general features |
| (c) Crops | **Strong default** for property/vehicle crops until a domain model exists |

Download: first use with `download=True` (e.g. `sync.py --dino`) writes under `.pilot-cache/models` via transformers; `local_files_only` when `download=False`.

### SigLIP (`google/siglip-base-patch16-224` as reference point)

| | |
|---|---|
| Role today | **Not in tree** |
| License | Apache-2.0 (Hub card) |
| Size | Hub reports ~0.2B parameters for base-patch16-224 — larger than DINOv2-small |
| MPS | Expected via transformers/PyTorch; not measured in this repo |
| (a) Place | Not place-specialized; optional text labels for region cues, not a CosPlace replacement |
| (b) Generic | Strong image-text embedding; good zero-shot labels |
| (c) Crops | Good for open-vocabulary attributes (color, body type, room type) when text prompts help |

Download: Hugging Face weights on first `from_pretrained`; keep behind optional flag and same interface as DINOv2 so default path stays CosPlace+DINO.

### CLIP (`openai/clip-vit-base-patch32` as reference point)

| | |
|---|---|
| Role today | **Not in tree** |
| License | MIT ([openai/CLIP LICENSE](https://github.com/openai/CLIP/blob/main/LICENSE)); Hub card may omit license field |
| Size | ViT-B/32 image encoder — larger than DINOv2-small, smaller than SigLIP-base |
| MPS | Via transformers/OpenCLIP; not measured here |
| (a) Place | Poor primary — contrastive web alt-text, not geo |
| (b) Generic | Adequate legacy baseline; SigLIP usually preferred if adding image-text |
| (c) Crops | Usable for zero-shot tags; prefer SigLIP or DINOv2 for new work |

## Comparison matrix

| Model | (a) Place | (b) Generic | (c) Crops | License | In repo now |
|---|---|---|---|---|---|
| CosPlace R18-512 | Primary | Weak | Weak | MIT (code) + released weights | Yes |
| DINOv2-small | Fusion / prior | Primary | Primary | Apache-2.0 | Yes |
| SigLIP base | Optional cues | Optional | Optional (text) | Apache-2.0 | No — planned optional |
| CLIP ViT-B/32 | Avoid as primary | Legacy | Legacy | MIT (OpenAI repo) | No — deferred |

## Recommendation

1. **Keep CosPlace** for (a) place retrieval and gallery indexes.
2. **Keep DINOv2-small** for (b)/(c) and as gallery fusion prior.
3. **SigLIP optional** behind the shared encoder interface (sibling `pilot/encoders.py`), off by default, for text-conditioned crop/attribute experiments.
4. **Do not** make CLIP the default; no upside over SigLIP for new image-text work, no upside over CosPlace for place.
5. **Local matchers stay** ALIKED + LightGlue for verification — orthogonal to global descriptors.
6. **Vision LLMs** (`lib/vision.mjs` free pool) remain a separate cascade stage for language/scene reasoning, not embedding search.

## Weights download requirements

| Artifact | How obtained | Offline after cache? |
|---|---|---|
| CosPlace + ALIKED + LightGlue | `fetch_weights()` / `npm run pilot:setup` | Yes, checksummed files under `.pilot-cache` |
| DINOv2-small | transformers download into `.pilot-cache/models` when allowed | Yes once cached; `local_files_only` otherwise |
| SigLIP (future) | Hugging Face on first optional enable | Same pattern; do not pull in default `pilot:setup` until chosen |
| Free VLMs | OMP provider at analyze time | Network + quota required |

Setup still needs network once. Matching an indexed Lublin/gallery hit can run fully local.

## Interface expectation (for `pilot/encoders.py`)

When the encoder module lands, expose one callable shape for CosPlace, DINOv2, and optional SigLIP (embed single / embed batch / device). Callers (`property.mjs`, `vehicle.mjs`, gallery tooling) consume float vectors only. Never convert cosine to a fake probability in that layer.

## Measured references (not new claims)

- Landmark pilot counts: `pilot/lublin/BENCHMARK.md`.
- City-scale footpath retrieval failure analysis + embed throughput notes: `pilot/lublin/street-level-recall.md`.
- Do not extrapolate those tables to SigLIP/CLIP or to global Top-1 km accuracy.
