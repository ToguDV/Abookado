# ADR-0089 — A chapter's own fraction is the only page scale two engines share

**Status** Accepted · 2026-12-12 · the phone's page placement retired by ADR-0095 · completes
ADR-0084 and ADR-0087

**Context.** Both readers resume by chapter now, and the owner reports that the chapter is right
and the *page* is not:

> Reading «El diario de un hombre decepcionado» on the desktop, I leave it a few pages into chapter
> «1912» — `Chapter 19`, the page that opens on *«—A ti te disgusta el estilo asilvestrado, pero yo
> lo prefiero…»*. I open the same book on the phone and it starts at the top of «1912» — *«Por fin
> empiezo a reconciliarme con el trabajo del Museo…»*. I turn one page there, close it, and the
> desktop reopens at the chapter's start too.

The chapter is not the defect: the page inside it is. `resumeTargetFor` picks the chapter by `href`
(ADR-0087) and then places the page with `nearestPositionToFraction(chapter, saved.fraction)` — the
*whole-book* fraction, which ADR-0084 had already proved is measured differently by the two
engines and therefore names a different chapter. Placing a page *inside* one chapter with it is the
same mistake one level down, and it is not a rounding error. Measured on that book:

- Readium gives a resource `ceil(storedBytes / 1024)` positions
  (`EpubPositionsService.ReflowableStrategy.ArchiveEntryLength`, the `recommended` strategy of
  Readium Kotlin 3.3.0) and `totalProgression = (position - 1) / total`; foliate weighs a section
  by its zip entry's `uncompressedSize` (`view.js`'s `makeZipLoader`, `SectionProgress`).
- The book is 28 spine items: 745 385 bytes uncompressed, 288 318 stored, 296 Readium positions.
- Chapter 18 is `OEBPS/Text/1912.xhtml`: 31 266 uncompressed, 12 522 stored, so 13 positions —
  totalProgression **0.23986 → 0.28041**. On foliate's scale that chapter is **0.19368 → 0.23563**.
  The two ranges do not overlap at all: by chapter 19 the scales have drifted **4.6 points**, more
  than the chapter's whole **4.2-point** share of the book.
- Therefore *every* fraction foliate can report from inside that chapter is below Readium's first
  position for it, and `nearestPositionToFraction(chapter, …)` answers **position 72, the chapter's
  first page**, whatever page the owner was on. The owner's place — 3 412 characters into a
  30 169-character chapter, 11.3% in — reopened at 0%.

Nothing about convergence was wrong: after one page on the phone, its locator row (whose
`progression` is 2%) put the desktop where the phone was, at the chapter's start. Two devices
agreed, on the wrong page.

**Decision.**

- **A position carries where inside its chapter it sits.** `ReadingProgress` and
  `SaveProgressRequest` gain `chapterFraction?: number` — 0–1 through the chapter's *own resource*.
  Migration **18** adds `alter table progress add column chapter_fraction real`; the phone's SQLite
  schema reaches **5** with `chapter_fraction REAL` on `position`, through the file's `hasColumn`
  pattern. The column is written by the winning write, NULL included, exactly as `href` is: a stale
  page inside a chapter the row has left would be believed.
- **Both engines can measure it, because inside one resource there is nothing to weigh.** The phone
  writes `locations.progression` — Readium's `scrollX / contentWidth`, which in a paginated
  resource is `currentItem / pages` (`R2BasicWebView`) — through
  `chapterFractionForLocator`, clamped. The web writes the paginator's own number,
  `(page - 1) / (pages - 2)` for a paginated section and `start / viewSize` for a scrolled one
  (`paginator.js`, `#afterScroll`), read from the renderer's public accessors by
  `chapterFractionOf` in `app/lib/reader/foliate.ts`; it is the value `view.js` has already folded
  into its whole-book fraction by the time the reader hears the event, so it cannot be recovered
  from the event and is asked for directly.
- **Both readers place the page with it, and fall back to the chapter when it is absent.** The
  phone's `positionAtChapterFraction` mirrors the engine's own rule — `ceil(p * (n - 1))` over the
  chapter's positions, which is what `EpubNavigatorFragment.notifyCurrentLocation` reports a
  landing with (ADR-0085) — and the target hands that position *and* the fraction to `goTo`, whose
  `R2EpubPageFragment.loadLocator` scrolls to `setCurrentItem(round(progression * pages))`: the
  page, not the position grid's ~1.6-page step in a long chapter. The web already placed a locator
  row by `locations.progression` (ADR-0086); `locatorResumeTarget` now falls back to the row's
  `chapterFraction` when a locator carries none.
- **Only an EPUB writes one.** A PDF's `section` is already the page (ADR-0077) and its
  fixed-layout renderer offers no page grid, so both clients omit the field and both readers ignore
  it if one arrives: a page is not a fraction of itself.
- **Nothing else moved.** Capture ordering, the forward-only guard, the tombstone rules, the
  arming rules that make an opening not a capture (ADR-0072, ADR-0085) and the offline queue's
  semantics are untouched; the queue stores the whole request as JSON, so it carried the field
  without a change, and the phone's `position` row keeps it so a library row this device adopts
  does not lose its page.

**Rejected.**

- **Read the page out of the CFI's character offsets on the phone.** The offsets are steps through
  *foliate's* parsed document — a browser's DOM — and Readium builds its own tree from the same
  XHTML; the two need not agree on a step boundary, a text node or a character index. A resume
  would also have to open and walk a document to place one page, and become a resume that can fail
  on a book that otherwise opens.
- **Send an excerpt with every position and search for it.** That is the right shape where there is
  no place at all — a CFI highlight on the phone (gap 6) — and the wrong one here: it puts a text
  walk on every page turn, on both clients, for a place the engines can already measure.
- **Invert the whole-book fraction through the chapter's share of the book.** That assumes the two
  engines weigh the book identically, which is precisely the premise that fails — 745 385 against
  288 318 bytes in this book, and the ratio is not constant per file.
- **Have the web write a Readium-shaped position, or the phone a CFI.** One dialect per row is the
  contract that keeps either client's own resume exact (ADR-0066); a second string per row is a
  second thing to keep in step.
- **Widen the landing tolerance so the chapter's first page counts as close.** The tolerance around
  a resume target exists to tell a landing from a move (ADR-0085), not to excuse a page nobody
  asked for.
- **Normalise on the server.** A route that opened the book to translate one engine's measure into
  the other's would undo ADR-0021 and ADR-0087's separation.

**Consequences.**

- **The report is a test.** `mobile/test/reader.cross-engine.test.ts` replays the book's measured
  spine, asserts the scale drift first (foliate's whole range for «1912» lies below Readium's whole
  range, and the drift is wider than the chapter) and then the resume: the same row opens at
  position 74 (the page the owner left, `ceil(0.1131 * 12)` into the chapter) where the previous
  `resumeTargetFor` answered 72, the chapter's start. Only the numbers are in the repository, never
  the book.
- **The wire is pinned by four** in `server/reader.progress.test.ts` — a fraction round-trips
  through `GET`, a refused older capture keeps the stored one, a winning write that omits it clears
  it, and `0` is stored as a fraction rather than dropped as an absence — plus the range check
  (outside 0–1 is a `400`, both ends are legal).
- **The phone's rules are pinned by four** in `mobile/test/reader.test.ts`: the chapter's own
  fraction chooses the page and the whole-book one does not interfere, a fraction outside 0–1 is
  clamped, a fraction that is not a number is treated as absent (the legacy fallback, unchanged),
  and a PDF keeps its page whatever the row carries.
- **The web's write is pinned by a row** in `e2e/app.spec.ts`: on the third chapter of the
  generated book, every `PUT` carries a `chapterFraction` inside 0–1, and the turned page's is a
  place in the chapter (below the two thirds where the chapter starts) rather than a copy of the
  whole-book number.
- **What is not fixed: a row without the field still lands at the chapter's edge.** Every row
  written before migration 18, and every write from a client that has not been updated, resumes by
  ADR-0084's rule; it gains the field the next time that owner moves in that book.
- **What is not fixed: the fraction is page-granular.** The two engines paginate a chapter
  differently — a font size, a margin, a viewport — so a resume can land a page away from the page
  the other device showed; it is a page of the same text, not the chapter's start. Making it exact
  would need an anchor in the text, which is gap 6's problem, not this one.
- **What is not fixed: gap 8.** A *range* CFI still restores at the start of its range on the web
  (`ARCHITECTURE.md`), a page before where the readout said; nothing here touches the same-engine
  offset.
