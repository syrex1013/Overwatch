# Design Specification --- Raven-Inspired Visual Intelligence Workspace

> **Purpose:** Use this document to redesign the existing private
> project's interface around the visual language, information hierarchy,
> and investigation workflows demonstrated by Graylark's Raven.
>
> **Important:** Treat Raven as a design reference, not a brand to
> clone. Reproduce the broad interaction patterns and visual principles,
> but do not copy Raven's logo, proprietary assets, exact text, or claim
> affiliation. Preserve this project's existing name, identity,
> functionality, and architecture.

## 1. Design direction

Build a **dark, map-centric investigative workspace** that feels like
professional operational software: restrained, dense, precise, and
optimized for analysts working with images, geographic candidates,
sources, and cases.

The interface should communicate:

-   **Evidence first:** images, source material, and reference imagery
    remain visible while results are reviewed.
-   **Map as workspace:** geography is a primary working surface, not a
    small decorative widget.
-   **Ranked leads, not verdicts:** candidates are presented in an
    ordered, inspectable way.
-   **Fast analyst workflows:** searching, filtering, comparing,
    annotating, and adding evidence should require few steps.
-   **Quiet visual hierarchy:** use typography, spacing, borders, and
    restrained color instead of large cards, gradients, or decorative
    effects.

The target is a polished desktop application at 1440 × 900 and above. It
must remain usable at 1024px and tablet widths. Mobile should prioritize
reviewing cases and results rather than reproducing every desktop
interaction.

## 2. Visual reference and interpretation

Study these public Raven references before implementation:

-   Product overview: <https://graylark.com/raven/>
-   Find Region result layout:
    <https://graylark.com/assets/img/stolen-car-region-results.jpg>
-   Case workspace:
    <https://graylark.com/assets/img/raven-case-workspace.png>
-   Street-level image comparison:
    <https://graylark.com/assets/img/stolen-car-street-compare.jpg>

Translate the references into these design principles:

1.  A narrow, persistent vertical navigation rail.
2.  A large dark map or evidence canvas occupying most of the viewport.
3.  Compact contextual panels docked to the left or right of the canvas.
4.  Floating controls and compact toolbars over the canvas.
5.  Ranked candidate results with clear selection and review states.
6.  A side-by-side or split-screen comparison mode for source and
    reference imagery.
7.  A case workspace that brings sources, map pins, results, and notes
    together.
8.  A restrained teal/green accent for primary actions and
    selected/confirmed states.

Do not reproduce Raven's exact branding, labels, or assets. Use the
existing product identity.

## 3. Design tokens

Create a centralized token system. Map these values into the project's
existing styling system rather than introducing a second design system.

### 3.1 Color palette

  Token                  Suggested value Use
  -------------------- ----------------- -----------------------------------------
  `--app-bg`                   `#0B0D0E` Main application background
  `--surface-1`                `#111516` Navigation and primary panels
  `--surface-2`                `#171C1D` Cards, drawers, secondary panels
  `--surface-3`                `#202728` Hovered and elevated surfaces
  `--surface-map`              `#101516` Map canvas background
  `--border-subtle`            `#293132` Dividers and panel borders
  `--border-strong`            `#3A4546` Active outlines and focused regions
  `--text-primary`             `#E7ECEA` Primary text
  `--text-secondary`           `#A0AAA7` Supporting text
  `--text-muted`               `#707C79` Metadata and quiet labels
  `--accent`                   `#19B99A` Primary actions and active controls
  `--accent-hover`             `#25CBAA` Hover state
  `--accent-soft`              `#123B34` Selected backgrounds
  `--info`                     `#70A9F5` Informational states and source markers
  `--warning`                  `#D7A451` Warnings and needs-review states
  `--danger`                   `#D66C6C` Errors and destructive actions
  `--success`                  `#70BD91` Verified/confirmed state

Use accent colors sparingly. The map, source images, and evidence should
remain visually dominant. Do not color every card or status badge.

### 3.2 Typography

Use the project's existing high-quality sans-serif if it is already
configured. Otherwise use **Inter** or **Geist Sans**.

-   Application labels: 11--12px, medium weight.
-   Body and controls: 13--14px.
-   Panel headings: 14--16px, semibold.
-   Page/workspace title: 16--18px, semibold.
-   Coordinates, IDs, timestamps, hashes, and technical metadata: use a
    legible monospace face.
-   Use sentence case. Avoid oversized marketing-style headings inside
    the application.

Keep line lengths short in dense panels. Use tabular numerals for
coordinates, scores, timestamps, and counts.

### 3.3 Shape, borders, and elevation

-   Panel radius: 8--10px.
-   Small control radius: 5--7px.
-   Pills: reserve for compact state labels, not general-purpose
    buttons.
-   Prefer 1px subtle borders over heavy shadows.
-   Use shallow shadows only for floating menus and overlays.
-   Avoid glassmorphism, bright gradients, oversized rounded cards, and
    excessive blur.

### 3.4 Spacing

Use a consistent 4px spacing scale:

`4, 8, 12, 16, 20, 24, 32, 40`

Dense operational panels should use 12--16px internal padding. Separate
major workspace regions with 8--12px gaps.

## 4. Application shell

### 4.1 Persistent navigation rail

Create a narrow left rail, approximately 48--56px wide on desktop.

It should contain icon-only navigation with tooltips:

-   Search / new analysis
-   Recent activity
-   Cases / investigations
-   Saved items or collections, if supported
-   Settings
-   Help
-   User/account menu

Requirements:

-   Use a consistent line-icon family.
-   Active navigation gets a subtle accent background and clear icon
    contrast.
-   Tooltips appear on hover and keyboard focus.
-   Keep the rail fixed while workspace content changes.
-   Do not add navigation items for features that do not exist.

### 4.2 Top workspace bar

Use a compact top bar, approximately 48--56px high.

Depending on the active screen, it may show:

-   Current case or analysis name.
-   Breadcrumbs.
-   Save/sync state.
-   Search or command entry.
-   Filters.
-   Map layers.
-   Timeline toggle.
-   Workspace view controls.
-   Account actions.

Keep actions grouped by purpose. Do not fill the bar with unrelated
icons.

### 4.3 Main workspace layout

The default desktop shell should support three functional regions:

1.  **Navigation rail:** 48--56px.
2.  **Primary canvas:** flexible; map, image, or comparison surface.
3.  **Context panel:** typically 300--360px, collapsible or resizable.

The context panel may dock to the right for candidate results or to the
left for source lists. Avoid showing multiple competing sidebars by
default.

Use a CSS grid or flex layout with explicit min-width handling. The
canvas must shrink gracefully without causing horizontal overflow.

## 5. Primary screens

### 5.1 New analysis / image intake

The initial state should make it obvious how to begin.

Include:

-   A large but restrained upload/drop zone.
-   Drag-and-drop and file-picker support.
-   Supported file types and size limits.
-   A recent sources area if the product already supports it.
-   Clear privacy/processing information where relevant.

After upload, transition into the analysis workspace without making the
user navigate through unnecessary wizard screens.

### 5.2 Find Region / geographic results

This is the primary Raven-inspired screen.

**Layout**

-   Map canvas occupies approximately 65--75% of the available width.
-   Candidate/results panel occupies approximately 300--360px.
-   A compact source thumbnail or source summary remains accessible.
-   The selected candidate is visible on the map and in the result list.

**Map canvas**

-   Use a dark, low-contrast basemap.
-   Keep labels legible but subdued.
-   Use muted roads and boundaries.
-   Show candidate markers and geographic search areas.
-   Cluster overlapping markers at low zoom levels.
-   Selected candidate: accent-colored marker and clear outline.
-   Other candidates: subdued, distinguishable markers.
-   Use restrained map controls in a floating bottom-right group.
-   Include attribution where required by the map provider.

**Candidate list**

Each candidate row should show:

-   Rank.
-   Region/city label.
-   Country or administrative area.
-   Similarity score, explicitly labelled as similarity.
-   Approximate search radius when available.
-   Coordinates in a secondary line.
-   Review status.
-   A clear action to refine or inspect the candidate.

The top candidate may receive a subtle selected outline, not a giant
brightly colored card.

**Result detail**

When a candidate is selected, show:

-   Candidate name and rank.
-   Similarity score and its meaning.
-   Search radius and coordinate precision.
-   Supporting visual signals.
-   Contradictory or missing signals.
-   Source/model provenance.
-   Actions such as refine, compare, add to case, copy coordinates, or
    open source.

Never label a raw similarity score as a probability or certainty
percentage unless the underlying model is calibrated and the metric is
genuinely a probability.

### 5.3 Find Street / visual candidate verification

This screen should prioritize image comparison.

**Default layout**

-   Two large image panes: original source and selected reference image.
-   A compact top toolbar with candidate navigation and comparison
    controls.
-   A narrow candidate strip or drawer.
-   A contextual details area for the selected match.

**Interactions**

-   Split-view divider can be dragged.
-   Support side-by-side and overlay modes if feasible.
-   Zoom and pan should be synchronized where useful.
-   Allow independent zoom when analysts need to inspect details.
-   Provide fit-to-screen and reset controls.
-   Show image source, capture date if known, and retrieval timestamp.
-   Allow analysts to mark a candidate as confirmed, rejected, or needs
    review.
-   Keep the source image visually distinct from reference imagery.

**Comparison annotations**

Allow optional, analyst-created annotations such as:

-   Matching facade or roofline.
-   Road geometry.
-   Window placement.
-   Driveway or entrance.
-   Vegetation.
-   Signage or street furniture.

Annotations must be clearly distinguished from model-generated
observations.

### 5.4 Case workspace

The case workspace should be the operational home for an investigation.

Use a map-first layout inspired by the Raven case screenshot:

-   Narrow source panel on the left.
-   Large map canvas in the center.
-   Contextual details panel that opens when an item is selected.
-   Compact toolbar along the top.

The source panel should support tabs or filters such as:

-   Sources
-   Notes
-   Activity

Group source items by type when the existing data model supports it:

-   Geolocation
-   Vehicle identification
-   Image verification
-   User pins
-   Reference imagery
-   Other evidence

Each source row should show a thumbnail, filename/title, timestamp,
type, and a small state indicator. Avoid displaying unnecessary metadata
in the list; reveal details on selection.

Map items should be selectable and linked to their originating source.
Selecting a source should focus the map on its associated location where
one exists.

### 5.5 Vehicle identification

Use the same visual language as geographic results:

-   Source image prominently displayed.
-   Ranked vehicle candidates in a compact panel.
-   Make/model/year as the candidate title.
-   Similarity score clearly labelled.
-   Distinguishing visual attributes.
-   Candidate comparison where multiple results exist.

Do not use a large decorative vehicle dashboard. Keep it consistent with
the rest of the investigative workspace.

### 5.6 Image verification

Use a two-column layout:

-   Original image on the left.
-   Assessment and forensic signals on the right.

Show individual signals rather than one oversized definitive verdict:

-   AI-generation indicators.
-   Face-manipulation indicators.
-   Metadata inconsistencies.
-   Image integrity observations.
-   Model/tool provenance.
-   Limitations and uncertainty.

Use neutral language such as "signal detected," "inconclusive," or
"requires review." Do not imply that a detector proves authenticity or
manipulation.

## 6. Reusable components

Build or adapt reusable components that fit the existing framework:

-   `AppShell`
-   `NavigationRail`
-   `WorkspaceTopbar`
-   `MapWorkspace`
-   `ContextPanel`
-   `SourceList`
-   `SourceListItem`
-   `CandidateList`
-   `CandidateRow`
-   `CandidateDetail`
-   `SimilarityIndicator`
-   `ReviewStatus`
-   `ImageViewer`
-   `ImageCompare`
-   `MapMarker`
-   `MapControls`
-   `EvidenceTimeline`
-   `CaseActivity`
-   `EvidenceMetadata`
-   `EmptyState`
-   `LoadingState`
-   `ErrorState`
-   `ConfirmActionDialog`

Do not create a component for every small wrapper. Reuse existing
project components when appropriate.

## 7. Interaction and state design

Every visible control must have a real function.

Required states:

-   Empty / no source selected.
-   Uploading.
-   Processing.
-   Results available.
-   No candidates.
-   Candidate selected.
-   Candidate under review.
-   Candidate confirmed.
-   Candidate rejected.
-   Reference imagery unavailable.
-   Network/provider error.
-   Analysis failed.
-   Saved / syncing / unsaved changes.

Interaction rules:

-   Preserve current analysis state when opening and closing panels.
-   Keep candidate selection synchronized between list and map.
-   Use optimistic UI only where rollback is reliable.
-   Provide useful progress messages for long-running work.
-   Make destructive actions explicit and reversible where possible.
-   Keep keyboard focus visible.
-   Support Escape to close transient overlays and drawers.
-   Do not make hover the only way to discover an action.

## 8. Responsive behavior

### Desktop: 1440px and wider

-   Full navigation rail.
-   Large map/evidence canvas.
-   Docked context panel.
-   Full split-image comparison.

### Compact desktop: 1024--1439px

-   Keep navigation rail compact.
-   Reduce context panel width.
-   Allow the panel to collapse.
-   Keep map controls accessible.
-   Avoid shrinking text below readable sizes.

### Tablet: 768--1023px

-   Navigation may become a compact top or side menu.
-   Context panel becomes a drawer.
-   Candidate list and map may switch between tabs.
-   Image comparison can stack vertically.

### Mobile: below 768px

-   Prioritize source review, candidate details, and case browsing.
-   Use full-screen map and image views.
-   Move secondary controls into menus.
-   Avoid attempting to render the full desktop three-panel layout at
    once.

## 9. Motion and feedback

Use subtle, fast transitions:

-   120--180ms for hover and focus.
-   160--220ms for drawers and panel changes.
-   Avoid animated map movement unless it helps orientation.
-   Respect `prefers-reduced-motion`.

Use skeletons or progress indicators for loading. Do not use decorative
pulsing or looping animations in the main workspace.

## 10. Accessibility and usability

-   Meet WCAG AA contrast for normal text and controls.
-   Provide keyboard navigation for all primary workflows.
-   Use semantic buttons, inputs, labels, and headings.
-   Provide tooltips for icon-only controls.
-   Do not encode status by color alone; pair color with text or an
    icon.
-   Ensure map actions have accessible alternatives in lists.
-   Make image comparison usable with keyboard controls where feasible.
-   Preserve visible focus states.

## 11. Implementation requirements for the coding agent

Before modifying the UI:

1.  Inspect the current frontend framework, styling system, routing, and
    component library.
2.  Identify existing screens and reusable components.
3.  Capture or document the current UI baseline.
4.  Map the design requirements above to the existing application.
5.  Identify which features already work and must not regress.

Then implement:

1.  Centralized design tokens.
2.  Application shell and navigation.
3.  Map-first analysis layout.
4.  Candidate/results panel.
5.  Image comparison workflow.
6.  Case workspace.
7.  Consistent loading, empty, error, and review states.
8.  Responsive behavior and accessibility.

Engineering constraints:

-   Preserve the existing product name and branding.
-   Preserve backend behavior and API contracts.
-   Do not replace working features with mock screens.
-   Do not invent result data to make screenshots look convincing.
-   Do not remove existing functionality just to simplify the layout.
-   Reuse the current framework and dependencies unless there is a
    concrete technical reason to change them.
-   Keep components modular and maintainable.
-   Use real data from existing APIs and state.
-   Add or update tests for important interactions.
-   Do not add Raven logos, Raven names, or Graylark assets to the
    product itself.

## 12. Design acceptance checklist

The redesign is complete only when:

-   [ ] The application has a cohesive dark operational visual system.
-   [ ] Navigation is compact, persistent, and understandable.
-   [ ] The map or primary evidence canvas is the dominant workspace.
-   [ ] Candidate results are ranked and easy to compare.
-   [ ] Similarity and confidence are not conflated.
-   [ ] Source imagery remains accessible throughout the workflow.
-   [ ] Street/reference image comparison is practical and usable.
-   [ ] Case sources, pins, notes, and activity are connected.
-   [ ] Every visible control works.
-   [ ] Loading, empty, error, and review states are implemented.
-   [ ] The interface works at desktop, compact desktop, tablet, and
    mobile widths.
-   [ ] Keyboard focus and contrast are adequate.
-   [ ] Existing functionality and API contracts remain intact.
-   [ ] No fabricated data or placeholder interactions are presented as
    production functionality.

## 13. Final design objective

The finished product should feel like a serious visual-intelligence
operations environment:

-   Dark, restrained, and map-centric.
-   Dense without feeling cluttered.
-   Fast to navigate.
-   Built around images, ranked candidates, and evidence.
-   Clear about what is known, inferred, and still unverified.
-   Consistent across geolocation, image comparison, vehicle analysis,
    image verification, and case management.

**Use Raven's public interface as a reference for its layout and
workflow logic, then adapt those principles to this project's existing
identity and capabilities.**
