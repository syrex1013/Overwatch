# Lublin pilot benchmark

The gallery contains 11 photos from three public landmark areas. The nine
query photos are separate photographs by different contributors from the
matching reference views. Six show one of the indexed landmarks and three
are out of gallery. The controls include a different Polish gate, a Lublin
skyline without a usable reference view, and a Warsaw landmark.

The first six-reference experiment used SIFT and produced zero verified
matches. We inspected the missed viewpoints, added five reference photos,
and replaced SIFT matching with ALIKED and LightGlue. The results below are
from this pilot development set after that review. It is a small sample
without a separate city-wide test set.

| Measure | Result |
|---|---:|
| Correct landmark ranked first by CosPlace | 4 / 6 |
| Correct landmark in the CosPlace top three | 6 / 6 |
| Correct geometrically verified reference | 5 / 6 |
| Out-of-gallery controls rejected | 3 / 3 |
| Incorrect reference matches | 0 / 9 |
| Mean local matching time, warm Python process | 3.95 s |
| Correct first landmark from free OMP | 2 / 6 attempted, 2 / 4 answered |
| OMP requests that failed | 4 / 9 |
| Correct first landmark with local match or OMP fallback | 5 / 6 |

| Query | Local verification | OMP baseline |
|---|---|---|
| Castle keep, courtyard | Abstained | Predicted Wawel in Kraków |
| Castle front, elevated view | Castle, 146 aligned features | Correct |
| Cracow Gate, daytime | Gate, 234 aligned features | Predicted Poznań |
| Cracow Gate, night | Gate, 117 aligned features | Correct |
| Opatowska Gate, Sandomierz | Abstained | Predicted Kraków |
| Lublin skyline | Abstained | Provider quota |
| Palace of Culture and Science, Warsaw | Abstained | Provider quota |
| Trinitarian Tower, 2023 | Tower, 45 aligned features | Provider quota |
| Trinitarian Tower, 2012 | Tower, 24 aligned features | Provider quota |

The OMP baseline uses `xkiro/qwen/qwen3-vl-plus:free`. A separate diagnostic
confirmed the provider’s daily free-token quota response. The result counts
reflect both identification and availability on that run. Landmark naming is
scored using explicit aliases in the reference manifest. With three indexed
sites, top-three retrieval is mainly a coverage check. The benchmark has
landmark labels and does not measure camera-position error in meters.

Run `npm run benchmark:lublin` for the offline evaluation or
`npm run benchmark:lublin -- --live` for a new OMP comparison.

- [Reference manifest](references.json)
- [Query manifest](queries.json)
