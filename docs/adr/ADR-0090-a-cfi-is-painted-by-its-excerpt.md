# ADR-0090 — A CFI is painted by its excerpt, anchored to its chapter

**Status** Accepted · 2026-12-13 · completes ADR-0083, amends ADR-0076's reach

**Context.** Cross-engine annotations converged in one direction only. A locator written on Android
was listed and painted on the web by finding its selected text in the chapter and deriving a CFI in
memory (ADR-0072, ADR-0076). A CFI written on the web was listed on the phone with its chapter and
was jumpable, but never painted: the row was filtered out of the `annotations` decoration group
because `buildDecorations` asked `locatorForAnnotation`, which answers `null` for anything whose
dialect is not `'locator'` (ADR-0083).

ADR-0083 justified that with a claim about the engine: "a decoration needs a locator", so painting a
CFI on open was rejected as one native search per desktop highlight in front of the reader's first
page. The premise is half right. A decoration does need a locator, and a CFI is not one — but the
locator does not have to carry a position. Readium's decorator resolves a locator from its text:
`rangeFromLocator` builds a `TextQuoteAnchor` from `text.highlight`, with `before` and `after` as its
prefix and suffix, over the body of the resource the locator's `href` names, and only falls back to
`locations` when there is no highlight. The EPUB navigator hands the group to each loaded resource
filtered by `locator.href == link.url()`. So a chapter's resource plus its quote *is* a complete
anchor, and the engine finds the passage itself. No search, no iterator, nothing serialized in front
of the first page.

**Decision.**

- **A CFI row is painted from its excerpt in the chapter its spine item names.**
  `readerLogic.ts` gains `decorationLocatorFor`: a locator row still borrows its own locator
  unchanged; a CFI row resolves its chapter through `locatorForCfi` (ADR-0083, ADR-0087) and is
  returned as that chapter's `href` with `text.highlight` set to the row's trimmed excerpt.
  `buildDecorations` takes the positions and the book's format, and paints every row it can anchor.
- **Bookmarks stay unpainted.** A bookmark marks a place, not a passage, and the phone's own
  bookmarks were never painted either.
- **A PDF stays unpainted.** Readium's PDF navigator is not a text surface on this platform, so a
  desktop PDF row has no quote to anchor to; the chapter-and-page placement and the jump stay as
  ADR-0083 left them, and the row is listed, never painted (gap 5, gap 6).
- **A row with no excerpt or no chapter is skipped, not guessed.** An empty excerpt has no anchor,
  and a spine item this copy of the book does not have has no resource to paint in.
- **Repeated text inside the chapter paints its first occurrence.** The CFI's offsets after `!`
  are another layout's and are never interpreted; the row carries no context. This is the same
  first-hit-in-the-chapter rule `goToAnnotation` already lands on (ADR-0083), so the paint and the
  jump agree. Unlike ADR-0076's web-side mapping there is no context in the row to refuse with.

**Rejected.**

- **Resolving each desktop row with one search on open.** ADR-0083's rejection stands: a serialized
  `SearchIterator` per highlight delays the first page. It is also unnecessary — the decorator
  resolves the quote itself, in the resource it is about to paint.
- **Painting a CFI on a PDF by its page locator.** That locator names a page, not a passage; the PDF
  navigator applies no decorations, so the group would be silently dropped (gap 5).
- **Making the web store `before`/`after` beside every excerpt.** A new wire field and a backfill
  for every row, to disambiguate a repeat the jump would still land on first. If a real
  CFI→locator map is ever wanted, that is its own ADR (ADR-0083).
- **A CFI parser that reproduces the offsets.** After `!` a CFI is child indices and a character
  offset in foliate's DOM; Readium has no node-addressed position to map them onto.

**Consequences.**

- A highlight or note made in the desktop reader is painted at its passage in the Android reader,
  and a tap on it opens the row through `onDecorationActivated`. Both directions of gap 6's EPUB
  half are done: the web derives a CFI from a locator's text, the phone anchors a CFI's text.
- `mobile/test/reader.test.ts` measures the decision in plain Node: a `epubcfi(/6/4!/…)` row is
  painted at the second chapter's `href` with its excerpt as `text.highlight` and its own colour
  tint; a bookmark, a PDF row, a row past the publication's spine and a row with no excerpt place
  nothing. `npm run typecheck:mobile` covers the new signature; the paint itself needs a device
  (ADR-0068).
- What it does not deliver: a desktop PDF row is still unpainted on Android, and a phrase repeated
  inside one chapter paints the first occurrence rather than the passage the CFI pointed at.
