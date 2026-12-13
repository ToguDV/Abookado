# ADR-0034 — A fixed-layout page paints in its own document, and a PDF highlight is a range CFI

**Status** Accepted · 2026-12-04 · amends ADR-0022 (the PDF bullet) and ADR-0024

**Context.** ADR-0022 shipped page bookmarks for PDF and said why: a range CFI inside a canvas text
layer had not been verified to survive a reload, so the reader offered what it could prove. The
bookmark has been the only annotation a PDF could carry ever since, which is the one thing readers
do most.

Two things were in the way, and only the second one was the CFI.

The **painter** is the engine's. `view.js` asks the *renderer* for one `Overlayer` per content
document (`create-overlayer` → `attach`) and draws every annotation through it, but
`fixed-layout.js` never asked for one: `getContents()` returned a bare `{ doc }` with a
`// TODO: index, overlayer` beside it. `view.addAnnotation()` resolves a CFI, looks for a page
whose index matches, finds nothing, and returns as if it had painted. No overlay, no error.

The **range** was a real risk, but a measurable one. foliate's PDF handler re-rendered the page's
text layer into the same container on every zoom without clearing it, so each zoom appended a
second copy of the page at the new scale and left the previous spans in the document. A CFI built
before the zoom therefore pointed at spans that were still in the DOM and no longer where the text
was drawn — a highlight that drifts, not one that breaks.

**Decision.**

- **The fixed-layout renderer answers the same contract as the paginator.** `create-overlayer` is
  dispatched per page document, `attach` puts the SVG over the page and keeps it for
  `getContents()`, which now answers `{ index, overlayer, doc }`. Dispatched at frame load for a
  page that never re-renders itself (`onZoom` absent), and after each `onZoom` settles for a page
  that does.
- **A re-rendered page gets a fresh painter, not `redraw()`.** `Overlayer.redraw()` re-asks a
  `Range` for its rects, which is right for a reflow in the same document and wrong for a rebuilt
  one: pdf.js replaces the text layer, so every range the old painter holds is dead. The old SVG is
  removed and a new one announced, and the app repaints from `create-overlay` — the path ADR-0024
  already established for a new section. No second paint path exists.
- **The PDF handler clears the text layer before rebuilding it.** One page, one text layer, one
  deterministic node path. This also stops a zoom from duplicating the page's text for selection.
- **A PDF selection produces a range CFI like an EPUB's.** `view.getCFI(index, range)` with the page
  index; `annot` keeps `{ cfi, excerpt, color }` and its storage, routes and wire types are
  untouched.
- **Identity is positional within the page's text layer, and that is enough.** The layer is a
  function of the page's content, not of the zoom: the same file read by the same engine commit
  rebuilds the same spans, so a highlight survives close, reload, zoom and a re-render. A future
  pdf.js that changed the layer's structure would orphan them — the annotation stays listed and
  deletable and simply stops painting, which is the failure an EPUB CFI already has after a source
  edit. Content-addressed highlights are not in the CFI model for either format.
- **Two kinds of CFI, two jobs.** Progress and bookmarks keep the base page CFI ("where am I", page
  granularity, stable across zoom); highlights and notes keep the range they were selected from
  ("which passage"). `bookmarkOnCurrentPage` still compares page CFIs verbatim for fixed layout.
- **A page with no text layer offers nothing to select.** A scanned PDF gets bookmarks and nothing
  else, without a message pretending otherwise.

**Consequences.**

- `e2e/app.spec.ts` proves the whole path on a fixture PDF: a selection in the page's text layer
  paints, survives close and reload, survives a zoom (the marked old painter is gone and a new one
  is drawn), appears in `AnnotationsPanel`, and deletes cleanly from both the panel and the page.
- The vendored tree now has three patch sites instead of two: `pdf.js` asset resolution, the
  `fixed-layout.js` painter contract, and the `pdf.js` text-layer reset. `VENDORED.md` lists all
  three. A re-vendor that drops the middle one loses PDF highlights **silently** — nothing throws,
  the painter is simply never asked for — so the patch has to be re-applied from that file, not
  remembered.
- The overlay is a plain absolutely positioned SVG inside the page document with
  `pointer-events: none`, so pdf.js's text selection and its annotation layer keep working
  underneath; clicking a highlight still opens the drawer through the engine's own `hitTest`.
- A fixed-layout EPUB gets the same painter for free. Its pages are not re-rendered by a handler,
  so one overlay lives as long as the page and CSS scaling moves it with the text.
- Annotations are still created online only; a highlight made offline is still a backlog item
  ("Annotations created offline"). **Amended by ADR-0037.** That item shipped: a highlight or a
  note made with no network is queued and synced on reconnect.
