# ADR-0058 — The palette anchor scales by the frame's own transform, read live

**Status** Accepted · 2026-12-10

**Context.** `computeSelection` mapped a range into this window as the frame's origin plus the
in-frame rect. That is wrong on a pre-paginated EPUB at any zoom but 100%: the vendored
`fixed-layout.js` lays the iframe out at the page's unscaled size and scales the element itself
(`transform: scale(zoom)`, `transformOrigin: 'top left'`), and a rect read inside the frame
stays in unscaled pixels, so the palette landed a zoom factor away from the selection — up to a
page width at 50–200%. A PDF is exempt because the same code sizes its frame by the zoom instead
(`onZoom`: width and height multiplied, transform `none`) and pdf.js re-renders the page at that
scale, so its rects are already in window pixels. No test opened a fixed-layout EPUB, so the
displacement had nothing to fail against (ex-gap 7).

**Decision.** `computeSelection` derives the scale from the frame element at read time — its
bounding rect over its `offsetWidth`/`offsetHeight` — and multiplies the in-frame rect by it
before adding the frame's origin. Neither the zoom setting nor the renderer kind is read: the
ratio is 1 on the paginator's untransformed frame and on a PDF's sized-but-untransformed one, so
both map exactly as before, and a zoom changed while the palette is open is picked up by the
next read, the tap flush included (ADR-0057). The bounding rect's corner is where the frame's
(0, 0) lands however the transform is originated, so the mapping does not depend on
`transform-origin` either.

**Consequences.**

- **PDF and flowable behaviour are unchanged**, by construction rather than by a renderer gate:
  the derivation can only produce a scale other than 1 where the frame is actually presented
  scaled, which is the fixed-layout EPUB case it exists for.
- **The assumption is pinned where it can break**: a fixture EPUB with `rendition:layout =
  pre-paginated`, opened in `foliate-fxl` and zoomed to 200% and 50% through the settings slider,
  with the expected anchor computed from the renderer's zoom attribute — an independent source —
  and the frame's geometric and computed-transform scales asserted equal to it. Against the old
  formula the same harness missed the selection centre by 237 px at 200%.
- **Re-vendoring is the risk, and it is now a loud one**: if a future engine sizes the fixed
  iframe the way it sizes a PDF's, the ratio follows the presentation and the mapping stays
  right; if it scales in a way the bounding box no longer reflects, the smoke test's
  zoom-equality assertions fail rather than the palette drifting silently.
