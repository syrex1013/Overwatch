# Lublin street-view matching upgrade

## Goal and baseline

Locate permitted street-view screenshots and handheld photos across Lublin. A successful street-level match must land **within 50 m** of independently recorded ground truth. Report broader areas separately and abstain when the evidence is insufficient.

Use Image #1 at **51.252376, 22.585124** as the first regression. The current matcher found no geometric match in its top 25. The nearest frame in the 59,957-record Mapillary catalog is **64.2 m away**, the 3,000-image city index contains only **two frames within 100 m**, and a Panoramax query around the spot returned no imagery. Whether any nearby frame actually sees the path remains unverified.

## Build the reference coverage

- Index every downloadable frame in the existing Mapillary catalog. Make the build resumable by image ID, persist descriptors in batches, refresh expired thumbnail URLs, and report missing or undecodable frames. Keep the existing gallery searchable until the replacement passes validation.
- Import Lublin imagery from every source available: Mapillary, Panoramax, KartaView, Wikimedia Commons, Google Street View (`pilot/streetview.py probe --roads`, then `fetch`, then `index`), and contributed photo sequences. Preserve coordinates, date, heading when available, sequence, photographer, source URL, and license. No source is excluded for licensing. [Mapillary](https://help.mapillary.com/hc/en-us/articles/115001770409-CC-BY-SA-license-for-open-data) · [Panoramax API](https://docs.panoramax.fr/backend/api/api/) · [KartaView API](https://doc.kartaview.org/)
- Produce a GeoJSON coverage report for public roads and paths using OpenStreetMap. Flag segments without a reference camera within 50 m as capture priorities. Camera proximity measures coverage candidates. Confirm overlapping views separately. Start with the path in Image #1 and obtain independent views from both directions through permitted imagery or contributed captures. [OpenStreetMap attribution](https://www.openstreetmap.org/copyright)

## Upgrade retrieval and verification

- Generate bounded variants of each query from the original frame and overlapping crops. Detect common viewer chrome before matching. Project 360° reference frames into perspective views. Use CosPlace for initial retrieval and fuse its ranks with a second, pinned DINOv2 descriptor. Deduplicate by capture ID and diversify the shortlist across sequences and locations. [DINOv2 model card](https://github.com/facebookresearch/dinov2/blob/main/MODEL_CARD.md)
- Rerank geometrically verified candidates ahead of similarity-only hits. Reuse ALIKED and LightGlue, check that inliers span the scene, and test neighboring frames from the strongest candidates. Require agreement across distinct viewpoints for a street-level pin, or one exceptionally strong match that meets a threshold calibrated on separate development data. Conflicting locations or matches concentrated on repeated paving, vegetation, or viewer overlays should lower confidence.
- Keep the existing CLI and web entry points. Add a result status of `verified`, `area`, or `no-match`, plus the supporting source frames and uncertainty radius. A similarity-only hit can appear as a comparison photo. It never sets the pin. Query images stay local.

## Acceptance and rollout

- Add `npm run benchmark:lublin-city -- --manifest <path>`. Compare the current and upgraded galleries against the same held-out set of **120 real queries across at least 40 Lublin locations** and **50 negatives**, including outside-city and no-overlap images. Cover screenshots, handheld photos, footpaths, residential streets, crops, overlays, season changes, and similar-looking scenes. Keep query images and near-duplicates out of the reference index.
- Require **90% of queries with confirmed overlapping coverage** and **75% of all in-city queries** to return a verified result within 50 m. Require **zero verified pins on the 50 negatives**. Report retrieval recall, false pins, abstentions, and latency separately by input type and coverage status.
- Run Image #1 without passing its coordinates to the matcher. Require a verified result within 50 m after independent overlapping views are available. If those views remain unavailable, keep the case open as a coverage gap and require the app to abstain. Promote the new gallery only after the benchmark and a local API smoke test pass.
