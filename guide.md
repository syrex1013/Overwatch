# Guide: build Lublin coverage and run a match, start to finish

See `handoff.md` for current status/findings; this file is the generic run order.

## 0. Setup (once)
```sh
npm run pilot:setup   # uv venv, pilot/requirements.txt, then pilot:index (builds the landmark reference index, .pilot-cache/lublin.npz)
```

## 1. Build free city galleries (no key)
```sh
# Full city, every polygon-bounded source. --limit 0 means "all of them" under --city-boundary.
.venv/bin/python pilot/sync.py "Lublin" --city-boundary --limit 0 \
  --sources panoramax,kartaview --slug lublin-extra --dino

# Mapillary needs a free token (https://www.mapillary.com/dashboard/developers):
MAPILLARY_TOKEN=... .venv/bin/python pilot/sync.py "Lublin" --city-boundary --limit 0 \
  --sources mapillary --slug lublin-full --staging --dino
```
Output: `.pilot-cache/cities/<slug>.npz` (or `.pilot-cache/cities/staging/<slug>.npz` with `--staging`).
Anything directly under `.pilot-cache/cities/` is auto-discovered by `lib/gallery.mjs`; anything under
`staging/` is not — see the promotion gate in step 5.

A single disc instead of the whole city:
```sh
.venv/bin/python pilot/sync.py --lat 51.25237 --lon 22.585136 --radius 1000 --limit 200 \
  --sources commons,panoramax,kartaview --slug lublin-disc
```

## 2. Google Street View (optional, billed)
Needs `GOOGLE_MAPS_KEY` (Street View Static API enabled, billing on). Metadata lookups (`probe`) are free;
image downloads (`fetch`) cost ~$7 per 1,000 past the monthly 10,000 free images.
```sh
export GOOGLE_MAPS_KEY=...

# Metadata only, free. Either a disc:
.venv/bin/python pilot/streetview.py probe --center 51.252370,22.585136 --radius 300 --spacing 20 \
  --catalog .pilot-cache/google-lublin.jsonl
# ...or every OSM road in the city (needs .pilot-cache/lublin-road-map.json):
.venv/bin/python pilot/streetview.py probe --roads .pilot-cache/lublin-road-map.json --spacing 100 \
  --catalog .pilot-cache/google-lublin.jsonl
# Progress streams live to stdout and checkpoints the catalog every ~2.5%; safe to tail -f.

# Billed — decide a frame budget first ($budget / 0.007 ≈ max frames):
.venv/bin/python pilot/streetview.py fetch --catalog .pilot-cache/google-lublin.jsonl \
  --headings 0,90,180,270 --max-frames 1400

# Embed into a searchable gallery:
.venv/bin/python pilot/streetview.py index --catalog .pilot-cache/google-lublin.jsonl \
  --slug lublin-google --out .pilot-cache/cities/lublin-google.npz
```
Leave `--out` pointing outside `.pilot-cache/cities/` (e.g. a scratch path) to test a gallery without making
it auto-discovered yet.

## 3. Contributed / hand-captured sequences
A local JSONL manifest of your own photos (lat/lon/license/author required) can be merged in via
`pilot/sync.py ... --contributed manifest.jsonl` (needs `--city-boundary`). Useful for the Image #1 case:
on-path, both-direction captures the street-level sources don't have.

## 4. Run the matcher
```sh
node imageosint.mjs --lublin path/to/photo.jpg            # human-readable
node imageosint.mjs --lublin --json path/to/photo.jpg      # machine-readable
npm start                                                  # web UI at http://127.0.0.1:4173
```
Never pass the expected coordinates into any of this — there's no way to pre-filter by truth and still get an
honest answer.

## 5. Validate before trusting a result
```sh
npm test                                   # 34 unit tests + stamp/exif/vision/locate/web
npm run benchmark:lublin                   # pilot/benchmark.mjs: the small landmark reference set
npm run benchmark:lublin-city -- --manifest <path>   # pilot/city-benchmark.mjs: city-wide held-out queries
```
Acceptance bar from `plan.md` before promoting a staged gallery (moving it out of `staging/` into
`.pilot-cache/cities/`) or declaring a coverage gap fixed:
- ≥90% of queries with confirmed overlapping coverage verified within 50 m
- ≥75% of all in-city queries verified within 50 m
- 0% false verified pins on the 50 negative/out-of-city queries
