# ADR-0015 — The prototype was removed; the engine is documented, not vendored

**Status** Accepted · 2026-11-29

**Context.** A throwaway prototype validated the reading engine against the real library: EPUB,
PDF and AZW3 opened, positions restored, highlights painted. It lived in three untracked trees —
`spike/` (~112 KB of app and test scripts), `vendor/foliate-js/` (5.8 MB, pinned at `78914aef` plus
two patches) and `public/books/` (1.7 MB of fixtures). The owner asked to keep only the
documentation, and removing untracked trees also removes the only working copy.

**Decision.** Remove all three. Keep the measurements and the patch knowledge here. Do not vendor
the engine into the repository again until the application that consumes it is being written.

**Consequences.**

- Every number in `ARCHITECTURE.md` stays valid as a record, but nothing in the repo can reproduce
  it until the app exists. The provenance is this ADR.
- Re-vendoring means re-applying two patches to `pdf.js`. The code is exactly:

  ```js
  // replace:  new URL(`vendor/pdfjs/${path}`, import.meta.url)
  const pdfjsBase = new URL('./vendor/pdfjs/', import.meta.url)
  // Vite rewrites the URL above and drops the trailing slash
  if (!pdfjsBase.pathname.endsWith('/')) pdfjsBase.pathname += '/'
  const pdfjsPath = path => new URL(path, pdfjsBase).toString()
  ```

  and then delete `vendor/pdfjs/*.map` (7.4 MB of source maps that the glob would otherwise import
  as modules). Rationale in ADR-0009.
- **Ordering matters more than it looks.** Attach `load`, `relocate`, `create-overlay` and
  `draw-annotation` listeners **before** `await view.open(...)`. Attaching them afterwards misses
  the first section's events, which produced a false conclusion during the prototype ("PDF does not
  emit `relocate` on open"). It does: 1 event on open, 2 for EPUB.
- The prototype's browser checks (25 fixture assertions, 15 annotation assertions, a 10-book sweep)
  are gone with it. They were worth writing and should come back as the app's smoke suite, not as a
  side project.
