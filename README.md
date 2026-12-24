<!-- GitAds-Verify: 186C1262F1AF9541520443C24B53A4D8 -->

# Overwatch

Overwatch (ImageOSINT) estimates where a photo was taken from visible clues such as signs, road markings, architecture, and terrain. It returns up to three ranked candidates with an explanation, a qualitative confidence label, and Google Maps search links. If the photo provides too little evidence, it returns an empty candidate list.

## Local web workspace

```sh
bun run start
```

Open [localhost:4173](http://127.0.0.1:4173). The server binds to loopback.
Use `PORT=4180 bun run start` to change the port. Drop a photo or choose one,
then select **Analyze image**. **Try the Lublin example** loads a recorded reference match
without calling OMP. Live analysis checks the Lublin index first when installed.
Images without a confirmed reference match go through OMP to XKiRO. The atlas
uses the location of the photographed landmark for a reference match and an
approximate city point for other results.

The atlas uses [NASA Earth Observatory’s Black Marble imagery](https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps/)
and [Natural Earth populated places](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-populated-places/).
The Lublin example uses a [resized photo by Pankrzysztoff](https://commons.wikimedia.org/wiki/File:Brama_Krakowska_Lublin.JPG),
licensed under [CC BY-SA 3.0 Poland](https://creativecommons.org/licenses/by-sa/3.0/pl/deed.en).

## Data coverage tab

The **Data coverage** tab (or `#coverage`) summarizes what the workspace can match
against, from `GET /api/coverage`: Lublin landmark reference and benchmark counts,
every synced city gallery with its indexed photo count, geolocated catalog records,
sources, and footprint, and the road-proximity report from `pilot/city_coverage.py`
(share of road length with a camera within 50 m). A map plots catalog photo density
over the road basemap. Indexed counts come from the gallery `.npz` files via
`pilot/coverage_info.py`; catalog and road figures degrade to a sync hint on a fresh
checkout. Camera proximity is not viewpoint confirmation, and staged galleries are
shown as staged because they are not searched until promoted.

## Location pipeline

Analysis runs as a cascade and stops as soon as a stage produces a confident
result:

1. **EXIF analysis.** JPEG files carrying GPS metadata in their EXIF block return
   the embedded coordinates directly, with the place name resolved through
   Nominatim. Camera metadata (make, model, software, date/time, dimensions)
   is parsed from the same block and reported as `report.exif` even when
   there is no GPS fix; the stage then reports `metadata` instead of `absent`.
2. **Text analysis first.** Text is read locally with the macOS
   Vision framework (tesseract is used elsewhere) and parsed for a camera or
   GPS-stamp overlay: `Latitude 51.252392 / Longitude 22.585128`, degrees and
   minutes, bare `51.252392, 22.585128` pairs, and localised labels such as
   `Szerokość` / `Długość`. A stamped photo returns an exact pin with the
   printed accuracy (typically ±5–20 m) and the nearest address. Recognised
   text that carries no coordinates is passed to the vision model as a hint,
   so a readable street sign or shop name still helps.
3. **Lublin reference match.** If the pilot is installed, the image is compared
   against the local CosPlace + ALIKED/LightGlue index. A geometric match
   returns a high-confidence landmark candidate with an exact pin and the
   matched reference photo.
4. **City gallery.** If a local gallery has been synced for a city
   (`pilot/sync.py`), the image is embedded with the same CosPlace model and
   ranked against every photo in it, then the top hits are confirmed with
   ALIKED + LightGlue. A geometric match returns a high-confidence pin within
   about 60 m of where that gallery photo was taken, with the photo shown for
   comparison. A hit that is only similar stays as a medium-confidence
   fallback and is dropped below 0.35 cosine similarity, where unrelated
   scenes live. Galleries are plain local files, so this stage needs no
   network and no model quota.
   Galleries built with `pilot/streetview.py augment` also carry MegaLoc vectors;
   when present they add the largest rank bonus to the priority score, ahead of
   the DINOv2 prior. The promoted Lublin Google Street View gallery
   (159,012 frames) uses this path; similarity alone still never verifies a pin.
   Dark (night) queries additionally use SALAD vectors from a
   `<gallery>-salad.npz` sidecar when present (`pilot/build_salad.py` builds
   it, ~20 frames/s on MPS, row-aligned fp16): SALAD is fine-tuned on
   day/night pairs and ranks night truths far above the day-trained
   embedders. A night pin requires the SALAD-top frame to also pass an
   ALIKED geometry check; otherwise the search abstains.

   Ground-level photos of ordinary streets rarely align feature-to-feature
   with a street-level panorama, so a second, weaker test runs when no photo
   verifies: if at least five hits score 0.24 or better, average 0.22, and all
   sit inside a 300 m circle, the pin moves to the median of those hits with a
   radius of twice their spread (at least 250 m) and low confidence. That is
   weaker evidence than a verified match, but it is local: when the vision
   model stops at a country or guesses a different country, `arbitrate` puts
   the gallery cluster first and keeps the model answer as an alternative.
5. **Vision model.** The image is sent to a free vision model through OMP,
   which returns up to three ranked candidates with numeric latitude and
   longitude plus a confidence label. Each model is asked twice: a short,
   direct "where was this taken" question first (city, country, the detail that
   decided it), then the detailed estimate with that answer offered as a lead.
   If the detailed estimate dies on a timeout or quota error but the first read
   named a place, the pipeline keeps that name instead of returning nothing and
   geocodes it (`geocode` stage) into a city-sized pin with low confidence. The stage reads the scene like a field
   analyst: sign language and script, plate format, bollard, bin, bench and
   lamp design, paving and kerb style, road markings, overhead cabling,
   building period, vegetation and sun angle. Free models are pooled
   (`lib/vision.mjs`), so a model that is out of daily quota is skipped and the
   next one answers; the report records which models were tried. Estimated
   coordinates that reverse geocoding cannot place are kept as a hint but
   downgraded instead of presented as a precise pin.
6. **Street-level verification.** For each candidate that carries coordinates
   and a pin tighter than 2 km with better-than-low confidence,
   nearby reference photos are fetched from Wikimedia Commons and Panoramax
   (street-level imagery, strongest in France) and compared with ALIKED +
   LightGlue. A geometric match upgrades the candidate to a verified reference
   result with an exact pin and attribution. Verification is best-effort and
   only upgrades when the vision candidate lands within a few hundred metres
   of a reference photo.

Each candidate may carry `latitude`, `longitude`, `radius` (metres), and
`source` (`reference`, `exif`, `stamp`, `gallery`, or an AI estimate). The web workspace
plots the exact coordinates when available and falls back to an approximate
city point otherwise. Candidate map links point at coordinates when present.

Every report also carries `stages`, one entry per check that ran
(`exif`, `text`, `stamp`, `lublin`, `gallery`, `models`, `vision`, `geocode`,
`plausibility`, `references`, `verify`) with its
status and any error. A loose pin is reported as `references — skipped, pin too
coarse to verify` rather than pretending a 25 km circle was checked. When no candidate survives, the CLI and the web workspace
print those stages instead of a bare "no result", so a rate-limited model or a
missing matcher is visible rather than looking like an empty answer.

## City galleries

`pilot/sync.py` builds a searchable gallery for one city from free sources,
so a place you use often can be resolved offline instead of through a vision
model. It geocodes the city (or takes `--lat`/`--lon`), collects geotagged
photos, embeds them with the CosPlace model from the pilot, and writes
`.pilot-cache/cities/<slug>.npz`.

```sh
.venv/bin/python pilot/sync.py "Lublin" --radius 3000 --limit 200
.venv/bin/python pilot/sync.py --lat 51.2475 --lon 22.5663 --slug lublin-oldtown --radius 1500
```

`--sources` picks `commons`, `panoramax`, and `mapillary`. Mapillary needs a
free access token in `MAPILLARY_TOKEN` and is the most reliable of the three
for street-level coverage, including countries where Panoramax has none:

```sh
export MAPILLARY_TOKEN=...
.venv/bin/python pilot/sync.py --lat 51.2524 --lon 22.5851 \
  --slug lublin-bialkowska --radius 900 --limit 200 --sources mapillary
```

To cover the whole municipality, scan its boundary and build a distributed gallery.
The JSONL catalog contains every geolocated record returned by the scan. The gallery
limit controls thumbnail downloads and embeddings. Use `--limit 0` to attempt every
available thumbnail.

```sh
.venv/bin/python pilot/sync.py "Lublin, Poland" --city-boundary \
  --slug lublin-mapillary --sources mapillary --limit 3000
```

The catalog is written to `.pilot-cache/cities/lublin-mapillary.mapillary.jsonl`.
Mapillary images retain their source, photographer and license in gallery results.

Use **Lublin only** in the web workspace or run `bun imageosint.mjs --lublin --json IMAGE`
for local street-level matching from the scene. The report returns `verified`, `area`,
or `no-match`. The workspace shows up to three ranked visual matches even when the
scene is unverified. Each mapped match has a confidence label and a search-radius
circle. Running the city coverage export generates the offline street basemap.

Build a staged citywide gallery and measure its coverage before activation:

```sh
.venv/bin/python pilot/sync.py "Lublin, Poland" --city-boundary \
  --slug lublin-full --sources mapillary,panoramax --limit 0 --dino --staging \
  --catalog .pilot-cache/cities/lublin-mapillary.mapillary.jsonl
.venv/bin/python pilot/city_coverage.py --index .pilot-cache/cities/staging/lublin-full.npz \
  --out .pilot-cache/lublin-road-coverage.geojson
bun run benchmark:lublin-city -- --manifest queries.json \
  --candidate .pilot-cache/cities/staging/lublin-full.npz
```

The staged index stays outside automatic discovery. Downloads are reused by ID and
descriptor batches are saved as the build runs. With `--contributed references.jsonl`,
each JSONL record specifies `file` relative to the manifest, `latitude`, `longitude`,
`author`, and `license`. Optional fields are `source_url`, `license_url`, `sequence`,
`captured_at`, `heading`, and `panorama` for equirectangular images.

The benchmark manifest contains a `queries` array with `file` relative to the manifest,
`kind` (`screenshot` or `photo`), `inCity`, and `covered` (confirmed overlapping
imagery). In-city queries also require `site`, `latitude`, and `longitude`. Use
`--smoke` for a small check. It cannot certify rollout.

Commons is limited by its own load shedding, so a sync sometimes logs
`cirrussearch-too-busy-error` and keeps fewer photos than requested; rerun it
later. Satellite imagery, maps, diagrams, and thumbnails below 500 px are
skipped because they never match a ground-level photo.

Every synced gallery is searched automatically, and its photos are served from
`/gallery/<slug>/<file>` so a matched candidate can show the gallery photo next
to the query. Galleries live under `.pilot-cache/`, which is not committed.

## Google Street View frames without an API key

`pilot/google_fetch.py` downloads the same `google-{pano}-{heading}.jpg` frames
as `pilot/streetview.py fetch`, but through the keyless tile service that
streetview-dl-style tools use, so no billed requests are made. It accepts probe
catalogs, frames manifests, and Google Maps pano URLs, stitches each pano's
tiles at `--zoom` (default 3), crops 640×640 frames, skips frames already on
disk, and writes the matching `-frames.jsonl` manifest for `streetview.py index`:

```sh
.venv/bin/python pilot/google_fetch.py --catalog .pilot-cache/google-lublin.jsonl --dry-run
.venv/bin/python pilot/google_fetch.py --catalog .pilot-cache/google-lublin.jsonl --max-frames 8000
.venv/bin/python pilot/google_fetch.py "https://www.google.com/maps/@?api=1&map_action=pano&pano=PANOID&viewpoint=51.25,22.58"
```

Unofficial photospheres (`CAoS` ids) are rejected by the tile service, so the
fetcher unwraps them to their `CIHM` media ids and downloads the whole pano
from the lh3 endpoint instead.

Frame headings are relative to each pano's tile origin, because Google no
longer exposes the per-pano yaw offset that would make them absolute compass
headings. All eight directions are still captured, which is what gallery
matching uses. `--yaw-offset` labels crops absolutely when a pano's offset is
known. Use `--zoom 4` for sharper crops at four times the tile requests, and
`--dry-run` to estimate a catalog's size first.

## Lublin pilot

The pilot covers public views of Cracow Gate, Lublin Castle, and the Trinitarian
Tower. It retrieves local photos using CosPlace and verifies correspondences
with ALIKED, LightGlue, and a RANSAC homography. A verified result shows the
source and reference side by side. The pin identifies the photographed site.
The pilot does not estimate where the camera stood.

```sh
bun run pilot:setup
bun run benchmark:lublin
bun run benchmark:lublin -- --live
```

Setup uses `uv`, Python 3.13, and a checkout-local environment. It downloads
pretrained weights and builds the local reference index. Rebuild with
`bun run pilot:index` after changing the reference gallery. Setup requires
internet access. Matching an indexed reference runs locally.

The optional live benchmark sends only the bundled, re-encoded query photos
to the existing free OMP model. The offline benchmark reports candidate
ranking, correct matches, false matches, abstentions, and matching time.
The separate photo manifests contain source links, dates when known, and
license information. All bundled Lublin images were resized as needed to
fit 1,100 pixels on the longest edge and re-encoded to remove metadata.

- [Reference photo credits](pilot/lublin/references.json)
- [Benchmark photo credits](pilot/lublin/queries.json)
- [Measured pilot results](pilot/lublin/BENCHMARK.md)
- [Municipal landmark coordinates](https://lublin.eu/gfx/lublin/userfiles/_public/lublin/multimedia/publikacje/szlaki_lublina/szlaki_lublina_en.pdf)
- [CosPlace](https://github.com/gmberton/CosPlace) and [LightGlue](https://github.com/cvg/LightGlue)

## CLI

Use Bun 1.3+ and Oh My Pi (OMP) on your `PATH`. The default model is
`xkiro/qwen/qwen3-vl-plus:free`, using your existing OMP provider configuration.
No root dependencies are required. The web UI in `ui/` installs and builds with Bun (`bun install`, then `bun run build` there).

```sh
bun imageosint.mjs ./photo.jpg
bun imageosint.mjs --json ./photo.jpg
bun imageosint.mjs --help
```

The CLI accepts JPEG, PNG, and WebP files up to 12 MiB. It uses the same local
reference check as the browser. When no reference matches, it sends the image
to the selected provider through OMP. Uploaded files may contain embedded
metadata. OMP runs with session saving and model fallback disabled.
Use `--model PROVIDER/MODEL:free` to run a zero-cost vision model from your
OMP catalog directly and bypass the local reference check.

Confidence labels are model judgments. A map search points to the named candidate. Confirm it against reference imagery or visible signage before using it as a finding.

## Visual intelligence modules

Built on the existing cascade, not a replacement (see `docs/ARCHITECTURE_AUDIT.md`, `docs/IMPLEMENTATION_ROADMAP.md`, `docs/MODEL_SELECTION.md`):

- **Encoders** (`pilot/encoders.py`): CosPlace, DINOv2, SigLIP behind one lazy interface, MPS/CPU, sha256 embedding cache. `pilot/encoders.py embed --model cosplace --cache DIR image...`
- **Find Region** (`lib/region.mjs`, `lib/geo-index.mjs`): geohash coarse-to-fine clustering of gallery hits into top-10 candidates with radius, supporting/contradictory evidence, and logistic-calibrated probability kept separate from cosine similarity. Exposed as `report.regionCandidates` on gallery-backed analyses; precision via `analyze(image, { regionPrecision })`.
- **Evidence fusion** (`lib/evidence.mjs`): duplicate-signal grouping, >500 km contradiction detection, weighted reranking with per-candidate `evidenceIds` traceability.
- **Property / vehicle** (`lib/property.mjs`, `lib/vehicle.mjs`): room-level aggregation and vehicle-catalog ranking over caller-supplied real embedding similarities; uncertainty from runner-up margin. No ownership inference.
- **Environment** (`lib/shadow.mjs`): sun position + shadow-direction consistency for a claimed place/time.
- **Authenticity** (`pilot/forensics.py`, `lib/forensics.mjs`): ELA, double-JPEG, FFT resampling, metadata and noise-block signals. Weak heuristics, never proof. Opt-in: `bun imageosint.mjs --forensics --json photo.jpg`
- **Benchmarks** (`lib/benchmark.mjs`): geolocation (top-k, median/mean error, within 1/10 km, country/city), retrieval (Recall@k, MRR), authenticity (precision/recall/FPR/FNR; null on zero denominator).
- **Audit** (`lib/audit.mjs`): opt-in hash-chained JSONL via `IMAGEOSINT_AUDIT_LOG`; secrets stripped.

## Verification

`bun run test` exercises image detection, the OMP subprocess contract, map links,
inconclusive results, and rejection of unlisted models. Run the CLI with a
known-location photo to check the live provider.

## Limits

- The vision stage depends on free OMP models. Each free model has its own
  daily token quota, so the pool in `lib/vision.mjs` falls through to the next
  model when one is exhausted; when every pooled model is out of quota on the
  same day the stage stays unavailable and the CLI surfaces the last OMP error.
  Pinning a model with `--model` disables the fallback.
- EXIF GPS is read only from JPEG APP1 blocks. PNG and WebP metadata are
  not parsed.
- Street-level verification uses Wikimedia Commons, which has global but
  uneven coverage, and Panoramax, which is strongest in France and has no
  coverage in many cities. When no reference photo is nearby, the candidate keeps its
  AI-estimated coordinates.
- The matcher requires the Python pilot environment (`.venv` and
  `.pilot-cache/lublin.npz`); without it the Lublin stage is skipped.
- Reference photo downloads are capped at 4 MiB per image and 12 seconds per
  request.
- A text-free photo of an ordinary street usually resolves to a country or a
  shortlist of cities, not a street: the free models name plausible cities from
  paving, bins and vegetation rather than recognising the actual one, and they
  can flip between countries from one run to the next. A synced gallery for
  that area is what turns it into a neighbourhood-sized pin, because ranking
  and clustering use the actual local photos rather than the model's opinion.
- Wikimedia Commons throttles geosearch hard from a single IP; `pilot/sync.py`
  retries with backoff but a fresh gallery can fail for an hour at a time.
  Mapillary requires a token and splits bounding boxes that reach its 2,000-image cap.
- A gallery only covers the places it was synced for. Searching a city with no
  gallery silently reports the stage as `absent`.
- Set `IMAGEOSINT_OFFLINE=1` to skip Nominatim geocoding and Commons/Panoramax
  reference fetching entirely; the vision stage still runs.
- Confidence labels are model judgments, not calibrated probabilities.

## License

MIT — see [LICENSE](LICENSE). Bundled reference photos keep their own
licenses; see `pilot/lublin/references.json` and `pilot/lublin/queries.json`
for per-photo credits.


[![Sponsored by GitAds](https://gitads.dev/v1/ad-serve?source=syrex1013%2Foverwatch%40github&report=1)](https://gitads.dev/v1/ad-track?source=syrex1013%2Foverwatch%40github)

[![Report](https://gitads.dev/report-ad-flag.svg)](https://gitads.dev/report-ad?source=syrex1013%2Foverwatch%40github "Report this sponsored post")

