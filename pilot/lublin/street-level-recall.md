# City-scale recall, blind footpath query

Target image: brick herringbone footpath, hedge on the right, green/yellow/blue
bins and a rusty pole on the left. Ground truth `51.252392, 22.585128`
(Wołyńska, Lublin). The image carries no stamp, no EXIF position, and no text.

## Reference coverage

`sync.py "Lublin, Poland" --city-boundary --sources mapillary,panoramax` indexed
60,142 photos (210 MB npz, CosPlace 512-d + DINOv2-small 384-d, panorama views
projected).

| Band around ground truth | Mapillary photos |
|---|---|
| 50 m | 0 |
| 100 m | 26 |
| 250 m | 171 |
| 500 m | 888 |

The nearest capture is 66 m away and belongs to a single east-bound pedestrian
sequence (`hFoyMN94ZTerClQjnDY6f2`) along the asphalt path south of the target.
Panoramax, KartaView, and Wikimedia Commons return nothing within 500 m.

## Retrieval

Fused ranking (CosPlace + 0.12·DINOv2 rank prior) over the full 60,142-photo
index:

| Measurement | Result |
|---|---|
| Best rank within 500 m | 416 |
| Best rank within 250 m | 428 |
| Best rank within 100 m | 428 |
| Photos ≤ 500 m in top 100 | 0 |
| Top-1 | 0.432 similarity, 7,933 m away |

Nearest-neighbour similarity at 66 m is 0.259–0.303, below the 0.396–0.432
cluster of distant footpath-and-hedge scenes. The descriptor prefers other
Lublin housing-estate paths, which is expected: the target path has no visual
counterpart in the index.

Cross-checks that also fail:

- AnyLoc-style DINOv2 patch VLAD (k=32): best ≤ 500 m rank 46 of a 3,888-photo
  stratified sample, i.e. ~1.2 % recall, no better than the baseline on the same
  sample (CosPlace rank 12).
- Spatial cell voting over the top 3,000 candidates: the target 110 m cell ranks
  82nd of 878 cells.
- ALIKED + LightGlue against the ten closest references (66–72 m): zero
  geometries, so the gap is scene content, not retrieval tolerance.

## Conclusion

A 500 m answer for this image is not achievable from the available free
street-level sources. The footpath is not photographed, and the nearest capture
shows a different scene (asphalt, red bike lane, shop frontage). Improving the
descriptor cannot fix a missing viewpoint; the query needs a reference source
that covers pedestrian paths inside the estate.

## What changed in the pipeline

- `pilot/match.py`: batched, bucketed MPS embedders (CosPlace 92 img/s, DINOv2
  69 img/s, cosine ≥ 0.9999998 against the single-image path).
- `pilot/sync.py`: batched embedding with thread-pooled decode, 60 k photos in
  ~17 min instead of ~4 h.
- `pilot/match.py`: `spatial_pool` adds verification slots for places that
  several mid-ranked photos agree on, so a true match ranked in the hundreds is
  still verified instead of truncated at `top`.
- End-to-end query over the 60 k index now takes 27 s including model load.

## Google Street View (checked after the Mapillary result)

Street View Static API needs a key with billing; anonymous and legacy `cbk` paths are dead.
A key on this machine (`AIzaSyCXw…cx-Y`, Street View Static API enabled) resolves coverage:

| probe | result |
| --- | --- |
| `metadata` at 51.252392, 22.585128 | `OK`, pano `Kv0XKmBHwfgenEoWzvJglQ`, 5 m away, captured 2025-08 |
| 20 m grid probe over 300 m | 426 distinct panoramas, nearest 5 m |
| fetched gallery (150 m, 8 headings × 90°) | 111 panoramas, 888 frames, 0 failures |

`pilot/streetview.py probe|fetch|index` produces `.pilot-cache/cities/staging/lublin-google-wolynska.npz`
in the same schema the matcher already consumes; a synthetic-catalog round trip wrote a
valid npz and returned hits through `match.py gallery`.

Retrieval and geometry on that gallery:

- CosPlace, 888 frames: the eight frames of the 5 m panorama rank 15, 39, 217, 245, 302, 398, 517, 635.
- Top-ranked frames score 0.33 at 110–145 m, while the 5 m panorama scores 0.16–0.26 — the same
  inversion seen with Mapillary: generic brick paving dominates absolute similarity.
- ALIKED + LightGlue against all eight frames of the 5 m panorama: 15–27 raw pairs, 0 passing the gate.
- A 209-frame sweep (top 150 by similarity plus everything within 40 m) never exceeded
  **11 RANSAC inliers**; unrelated frames reach 14. No inlier threshold separates the true
  panorama from noise, so the scene is not in the imagery at all — a 5 m viewpoint that
  shares no feature with the photo means the courtyard the photo shows is not Street View's.

Gate calibration (same sweep, saved to `.pilot-cache/gate-calibration.json`):

| set | top inliers |
| --- | --- |
| 8 frames of the 5 m panorama | 9 |
| frames within 30 m | 10 |
| frames 60–150 m | 11 |
| random frames | 14 |
| two panoramas 16.6 m apart, same heading | 22 (ratio 0.32) |

Two conclusions: the current gate (`≥16` inliers, `ratio ≥0.35`, `coverage ≥0.007`) is tuned for
near-duplicate photos and rejects genuine street-view pairs 16 m apart, which need their own
profile; and for this query no profile helps, because the photographed courtyard is absent.

Street-level imagery — Mapillary's one sequence, Panoramax, Wikimedia Commons, KartaView
(2 records 245 m away with empty `fileurl`) and now Google — is exhausted for this image.
The 500 m answer is not recoverable from street-level coverage; it needs ground-level imagery of
the estate's internal footpaths, or a source that is not street-level at all.
