# ADR-0014 — Accept full-file downloads for now

**Status** Superseded by ADR-0033 · 2026-12-03

**Context.** `foliate-js` fetches the whole file before opening (`fetchFile`), ignoring `Range`.
The prototype server already answers `206` correctly; the engine just does not ask. Over a network,
an 89 MB PDF is an 89 MB download before the first page.

**Decision (provisional).** Ship with full downloads for EPUB (typically < 20 MB) and revisit for
PDF, where pdf.js supports range loading natively.

**Consequences.** If revisited, the clean path is a custom loader: pdf.js `getDocument({ url, range })`
instead of foliate's `makePDF(file)`, keeping the same `Book` interface. Not worth the patch until
there is a real network to measure.
