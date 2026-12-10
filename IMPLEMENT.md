# Mission: Upgrade This Existing Private Project with Raven-Class Visual Intelligence

You are acting as a Principal Software Engineer, Computer Vision Researcher, ML Engineer and OSINT Platform Architect.

Your mission is to deeply inspect and substantially improve the existing codebase in the currently opened repository.

The objective is to incorporate the publicly documented technical capabilities and architectural concepts behind Graylark's Raven (formerly GeoSpy), creating a highly advanced visual intelligence and image-geolocation system.

## CRITICAL PROJECT RULES

- This is a private, unreleased project.
- Do not rename the project.
- Do not introduce ThreatEye or any other unrelated project branding.
- Preserve the existing product identity, architecture and intended purpose.
- Do not publish, upload or expose private source code, datasets, credentials or project information.
- Do not replace the application with an unrelated implementation.
- Build on the existing codebase.
- First understand what the project already does, then identify how Raven-inspired capabilities can improve it.

Raven is a technical reference, not a source of proprietary code. Independently implement comparable capabilities using available research, open-source models and properly licensed datasets.

# 1. Repository intelligence

Inspect the complete repository.

Identify:
- Existing architecture.
- Programming languages and frameworks.
- Frontend and backend.
- Database and storage.
- Existing ML models.
- Image processing functionality.
- Geolocation functionality.
- External integrations.
- Existing APIs.
- Existing UI and workflows.
- Performance bottlenecks.
- Incomplete implementations.

Run existing tests and establish a baseline.

Create:
- `docs/ARCHITECTURE_AUDIT.md`
- `docs/IMPLEMENTATION_ROADMAP.md`
- `docs/MODEL_SELECTION.md`

Continue into implementation after the audit.

# 2. Raven-inspired geolocation engine

Develop a specialized visual geolocation pipeline.

Investigate and evaluate:
- Vision Transformers.
- DINOv2.
- SigLIP / CLIP.
- Geographic embeddings.
- Hierarchical geographic classification.
- H3 and S2 geographic indexing.
- Cosine similarity.
- Top-K retrieval.
- Coarse-to-fine location prediction.

The system should analyze:
- Architecture.
- Vegetation.
- Terrain.
- Roads.
- Infrastructure.
- Road markings.
- Building materials.
- Windows and facades.
- Environmental characteristics.
- Lighting and shadows.
- Regional construction patterns.

Build an engine that can estimate geographic location without requiring GPS or EXIF metadata.

Implement:
- Image embedding extraction.
- Geographic classification.
- Geographic candidate ranking.
- Similarity scoring.
- Confidence calibration.
- Uncertainty estimation.
- Search radius estimation.
- Evidence explanations.

# 3. Find Region

Implement regional geographic inference.

Return:
- Top 10 geographic candidates.
- Country, region and city where supported.
- Coordinates.
- Similarity scores.
- Confidence estimates where calibrated.
- Estimated search radius.
- Supporting visual characteristics.
- Contradictory evidence.

Support configurable geographic search precision.

# 4. Find Street

Implement a second-stage visual retrieval system.

Use the regional prediction to narrow the geographic search space.

Evaluate:
- Mapillary API.
- OpenStreetMap.
- Licensed street-level imagery.
- User-supplied georeferenced imagery.
- Other authorized visual reference datasets.

Implement:
- Geographic filtering.
- Visual embedding search.
- Cross-view matching.
- Candidate reranking.
- Local feature matching.
- Reference-image comparison.

Return ranked candidates with their reference images, source attribution and geographic information.

Do not fabricate matches or claim unsupported exact-address accuracy.

# 5. Find Property and Interior Matching

Build an interior-image matching engine.

Analyze:
- Room geometry.
- Floor materials.
- Tiles.
- Furniture arrangements.
- Windows.
- Kitchens.
- Bathrooms.
- Fixtures.
- Cabinetry.
- Wall finishes.
- Architectural details.

Support:
- Multiple images per property.
- Different camera angles.
- Room-level similarity.
- Property-level candidate aggregation.
- Reference-image comparison.

Investigate authorized property and short-term rental datasets.

Keep data-provider integrations modular.

Do not scrape restricted services or bypass access controls.

# 6. Vehicle identification

Implement a specialized vehicle recognition subsystem.

Recognize:
- Manufacturer.
- Model.
- Approximate model year.
- Body type.
- Distinctive vehicle characteristics.
- Trim where visually supportable.

Investigate specialized computer-vision models and appropriate reference datasets.

Support partial images and multiple viewing angles.

Return ranked candidates and uncertainty estimates.

Do not infer ownership or expose private owner identities.

# 7. Image authenticity and forensic analysis

Implement an image verification subsystem.

Investigate:
- AI-generated image detection.
- Face-swap detection.
- Image manipulation detection.
- Compositing.
- Lighting inconsistencies.
- Frequency-domain artifacts.
- Resampling artifacts.
- Metadata inconsistencies.
- Image provenance.

Provide individual forensic signals and supporting evidence.

Never treat an automated detection result as definitive proof of manipulation.

# 8. Advanced evidence intelligence

Build a unified image-analysis pipeline.

Include:

**EXIF**
- GPS.
- Timestamp.
- Camera manufacturer and model.
- Lens.
- Orientation.
- Software tags.

**OCR**
- Text recognition.
- Road signs.
- Building signs.
- Street names.
- Visible identifiers.

**Computer vision**
- Object detection.
- Scene classification.
- Architecture recognition.
- Vegetation classification.
- Image quality assessment.
- Perceptual hashing.
- Duplicate detection.

**Environmental analysis**
- Sun position.
- Shadow direction.
- Terrain.
- Weather and seasonal characteristics.
- Vegetation and climate indicators.

Preserve original files, calculate cryptographic hashes and perform transformations only on derivatives.

# 9. Multi-model evidence fusion

Implement a central evidence-fusion engine.

Combine:
- Geographic predictions.
- Visual embeddings.
- Reference-image matches.
- EXIF.
- OCR.
- Object detection.
- Architecture.
- Vegetation.
- Terrain.
- Infrastructure.
- Environmental evidence.

Implement:
- Evidence weighting.
- Duplicate-signal detection.
- Contradiction detection.
- Candidate reranking.
- Confidence calibration.
- Uncertainty estimation.

Keep similarity scores separate from calibrated probabilities.

Use LLMs for evidence summarization and reasoning over existing observations, not for inventing geographic evidence.

Every important conclusion must be traceable to its supporting evidence.

# 10. Investigation intelligence

Upgrade the existing investigation and case-management functionality where appropriate.

Support:
- Evidence collections.
- Image relationships.
- Geographic candidate maps.
- Investigation timelines.
- Analyst annotations.
- Source attribution.
- Reference imagery.
- Analysis history.
- Evidence graphs.
- Exportable reports.

Maintain a complete audit trail of important actions.

Do not introduce a separate application if these capabilities can be integrated into existing workflows.

# 11. Technical stack evaluation

Inspect the existing stack before selecting new dependencies.

Evaluate:

| Component | Technologies |
|---|---|
| Vision models | DINOv2, SigLIP, CLIP |
| ML framework | PyTorch |
| Image processing | OpenCV |
| OCR | PaddleOCR |
| Vector search | FAISS, Qdrant, pgvector |
| Geospatial indexing | H3, S2 |
| Geospatial database | PostGIS |
| API | FastAPI or existing backend |
| Maps | MapLibre GL |
| Object detection | YOLO-family models |
| Metadata | ExifTool |

Do not blindly introduce every technology.

Choose the best components based on actual project requirements.

Keep model providers, vector databases and external data sources replaceable.

# 12. Performance and deployment

Optimize for the actual development and deployment environments.

If the project runs locally on Apple Silicon:
- Support Metal / MPS where possible.
- Provide CPU fallback.
- Use memory-aware model loading.
- Implement inference batching.
- Cache embeddings.
- Avoid loading multiple large models simultaneously.
- Support background processing.
- Implement configurable concurrency.

If the project uses remote infrastructure, evaluate GPU inference and scalable processing separately.

Preserve local operation where possible.

# 13. UI and user experience

Improve the existing interface rather than replacing its visual identity.

Where appropriate, implement:

- Geographic candidate explorer.
- Interactive map.
- Side-by-side image comparison.
- Ranked visual matches.
- Evidence panels.
- Confidence indicators.
- Processing progress.
- Reference imagery.
- Investigation history.
- Case timeline.
- Evidence graph.

The UI should feel like professional investigative software, not a generic chatbot.

# 14. Benchmarking

Build an independent evaluation framework.

Geolocation:
- Top-1 accuracy.
- Top-5 accuracy.
- Median geographic error.
- Mean geographic error.
- Accuracy within 1 km.
- Accuracy within 10 km.
- Country and city accuracy.

Visual retrieval:
- Recall@1.
- Recall@5.
- Recall@10.
- Mean reciprocal rank.

Authenticity:
- Precision.
- Recall.
- False-positive rate.
- False-negative rate.

Prevent training/test leakage and use geographically diverse evaluation datasets.

Never invent benchmark results.

# 15. Security and data governance

Implement:
- Secure file handling.
- Input validation.
- API authentication.
- Rate limiting.
- Access controls.
- Case isolation.
- Secret management.
- Audit logging.
- Data retention controls.
- Dataset provenance.
- Model provenance.

Use properly licensed datasets and authorized reference sources.

Restrict precise private-location identification to documented, authorized investigations.

# 16. Execution strategy

Work incrementally.

Phase 1: Repository audit and architecture improvements.

Phase 2: Vision encoder and embedding infrastructure.

Phase 3: Geographic inference and Find Region.

Phase 4: Visual reference retrieval and Find Street.

Phase 5: Evidence intelligence and fusion.

Phase 6: Property and vehicle recognition.

Phase 7: Image authenticity.

Phase 8: UI and investigation workflow improvements.

Phase 9: Benchmarking, optimization and deployment.

Prioritize features based on their value to the existing project. Do not force irrelevant Raven modules into the product.

# 17. Mandatory engineering requirements

1. Preserve existing working functionality.
2. Do not perform unnecessary rewrites.
3. Do not introduce mock implementations disguised as working features.
4. Do not hardcode geographic predictions.
5. Do not invent accuracy figures.
6. Do not claim that a model is running when it is not.
7. Do not use unauthorized datasets.
8. Add automated tests.
9. Maintain compatibility with existing APIs.
10. Document migrations and dependencies.
11. Implement actual model inference where feasible.
12. Clearly distinguish implemented, partially implemented and deferred features.

# FINAL MISSION

Transform the existing private project into a sophisticated visual intelligence platform with capabilities inspired by Raven's publicly documented technology.

The objective is not simply to add more AI features.

The objective is to build a technically credible system combining:

- Specialized computer vision.
- Geographic embeddings.
- Hierarchical geolocation.
- Visual reference-image retrieval.
- Cross-view matching.
- Interior/property matching.
- Vehicle recognition.
- Image forensics.
- Evidence fusion.
- Geographic intelligence.

**Start by understanding the existing project. Then implement the highest-value improvements directly in its codebase. Run the application, test the implementation, fix regressions and document the results.**

Work autonomously. Make sensible architectural decisions and do not stop after producing a plan.
