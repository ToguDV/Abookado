# ADR-0022 — Reading memory is per book, last write wins

**Status** Accepted · 2026-11-29

**Context.** The reader opened books but forgot them. ADR-0010 already fixed the key: a CFI
only means something inside the book that produced it. The remaining questions were where the
position lives, what a "position" is for a PDF, how often it is written, and how annotations
are stored without inventing a sync protocol before there is a second device.

**Decision.**

- **Two tables, both cascading from `book`:** `progress` has one row per book
  (`book_id` primary key, `cfi`, `fraction`, `section`, `updated_at`); `annot` has
  `id`, `book_id`, `kind` (`bookmark`/`highlight`/`note`), `cfi`, `excerpt`, `note`,
  `color` (`moss`/`sage`/`sand`/`opal`), `created_at`, `updated_at`. Deleting a book is still
  one operation; SQLite removes the memory with the bytes.
- **Every query carries the book id.** `GET`/`PUT /api/books/:id/progress`,
  `GET`/`POST /api/books/:id/annotations`, `PATCH`/`DELETE
  /api/books/:id/annotations/:annotationId`. There is no lookup by CFI alone, and an annotation
  from another book answers `404`, not a wrong row.
- **Progress is last write wins, with a server timestamp.** The client debounces relocations by
  900 ms, flushes on close, `pagehide` and `visibilitychange` with `keepalive`, and does not
  merge. This is the single-reader consequence already accepted in ADR-0012.
- **EPUB stores the range CFI** that `relocate` produced. **PDF and fixed-layout EPUB store the
  base page CFI** (`view.getCFI(section)`), because a range CFI inside a canvas text layer has
  not been verified to survive a reload; the page index is the honest position for now.
- **Restore before trusting.** The reader fetches progress before opening, then calls
  `view.resolveNavigation(saved.cfi)` on the opened book. A CFI that does not resolve is
  discarded and the book opens at the text start. This is what turns ADR-0010 from a review rule
  into a runtime guard.
- **Highlights are created from a text selection on flowable EPUB.** The selection gives the
  CFI and the excerpt; the annotation is painted through the engine's `draw-annotation` event
  with the app's own SVG highlight, and `create-overlay` replays every annotation that resolves
  to the new section, oldest first, because the engine keeps one paint per CFI (ADR-0024).
  Notes are annotations of kind `note` and are edited through `PATCH`.
- **PDF/fixed-layout offers bookmarks, not text highlights.** A bookmark is a base page CFI and
  works; drawing a range highlight on a canvas remains unverified and is not offered rather than
  shipped broken.

**Consequences.**

- Opening a book costs three small reads (detail, progress, annotations) plus the file. While
  reading, a write happens at most every 900 ms and not at all on an idle page.
- Progress is server-side, so a second device sees it on the next open without a sync
  protocol. Offline reading and conflict resolution remain unbuilt (ADR-0012).
- A corrupted or foreign CFI cannot break the reader: it is resolved after `open` and dropped
  when it fails.
- Highlight painting lives in the app, not in the vendored engine; updating foliate-js does not
  change the stored CFI or the drawing code.
- PDF text highlights remain a known gap, now explicit in the UI instead of a crash.

**Amended by ADR-0023.** Writes are ordered by the client's capture time in `progress.captured_at`;
`updated_at` keeps its meaning as the server's clock, and a write captured before the stored one is
refused with `applied: false` instead of overwriting it.

**Amended by ADR-0034.** A fixed-layout page now paints in its own document and a text selection on
a PDF produces a range CFI, so the bullet above that says PDF gets bookmarks "not text highlights"
describes what shipped here, not what ships now. Progress and bookmarks still store the base page
CFI; a highlight or a note stores the range it was selected from.
