# ADR-0083 — An annotation says where it is, never which reader made it

**Status** Accepted · 2026-12-12 · amends ADR-0066, ADR-0072, ADR-0076

**Context.** Two dialects share one shelf (ADR-0066), and each reader had been honest about the
limit of its own by labelling the other's rows. The web marked every locator row *From Android* and
gave it a place of `57%` or the locator's own `title`; the phone listed every CFI row as *Created on
the desktop reader*, said `Desktop` where the place should be, and offered no *Go to* at all, because
`locatorForAnnotation` answered `null` for anything that was not a locator. So a note was a different
kind of object depending on the device that happened to make it: the same sentence, in the same
book, in the same drawer — one card jumps, the other cannot.

The two facts the labels stood for are not equal. "The web cannot read a Readium locator" is a limit
of a string the phone chose, and the web had already stopped honouring it: since ADR-0076 the drawer
lists a locator row, finds its selected text in the section and derives a CFI in memory. "The phone
cannot read a CFI" is true of the *offsets* in it — character positions inside a layout Readium did
not build — but not of the whole string. A CFI opens at the package document and steps to the
spine's `itemref` list (`/6/N`, so `N = 2 * (index + 1)`) before it leaves the package at `!`. That
one step is the spine index, which is what `section` already means in both dialects (ADR-0066,
ADR-0077): the chapter. Everything after `!` is the part this engine cannot read; the chapter's
identity was in the prefix all along.

**Decision.**

- **Nothing on a card names the device that wrote the row.** `Annotation.origin` and
  `Annotation.jumpable` are gone from the sheet's `AnnotationsPanel`, and so is the fallback
  sentence it drew when a row could not be jumped to. What remains is what the owner acts on: the
  kind, the place, *Not synced*, the excerpt, the note, and *Go to page*.
- **A CFI is placed by its spine item.** `mobile/reader/readerLogic.ts` gains `cfiSpineIndex` (the
  `/6/N` step, assertions stripped, `null` for anything that is not one) and `locatorForCfi`, which
  maps that index onto the publication's reading order (ADR-0077) and answers the chapter's first
  position — the page, for a PDF, whose positions *are* its spine items. `annotationLocator` tries
  this reader's own locator first and the CFI's chapter second, so `annotationPlaceLabel` answers
  `Ch. 4` for every row, whichever engine wrote it, and `—` only for a row this copy of the book
  cannot place at all.
- **The phone's jump searches for the passage inside that chapter.** A chapter start is a better
  answer than a dead card but not the note's sentence, and the phone carries the one thing both
  engines agree on: the excerpt. `goToAnnotation` calls `ReadiumView.search` with its opening words
  (`searchQueryForExcerpt`: cut at a word boundary, at most 80 characters, refused when it would be
  a single word and so match every page), keeps the first hit sharing the CFI chapter's href, and
  jumps to it. No hit, an unsupported search service (a PDF), or a bookmark with no excerpt lands on
  the chapter's first position. A row this copy cannot place raises the reader's own failure banner
  instead of moving the page nowhere.
- **The web's locator rows are placed the same way.** `panelAnnotations` names a locator row's
  chapter through `locatorSectionIndex` on the section ids the engine already exposes, keeping the
  `Math.round(fraction * 100)%` string only for a locator whose resource this book no longer has.
  The jump is unchanged: the CFI derived from the selected text, then `goToFraction`, then the href
  (ADR-0076).
- **Nothing on the wire changes.** `dialect` stays, the string stays in `cfi`, and each client reads
  as much of the other's as it can. Painting is unchanged too: the phone still does not paint a CFI
  row, because a decoration needs a locator and a search per highlight on open is not a price this
  fix pays — the card no longer promises it.

**Rejected.**

- **Keeping the badge and only making the row jumpable.** The badge is the part the owner asked to
  be rid of, and it was never carrying a fact they act on: the phone on the same library is one
  device, and "which device" is the sort of provenance that belongs in the wire type, not in the
  drawer.
- **A CFI parser on the phone that resumes the exact offset.** After `!` a CFI is `/4/2/2/1:34` —
  child-node indices and a character offset in *another engine's* DOM, derived from *its* spine
  document. Readium has no node-addressed position to map it onto; the search is the mapping, and it
  uses the sentence the owner actually selected instead of guessing at a node.
- **Deriving a locator on the web when the row is created and storing it beside the CFI.** That is a
  new wire field, a new column and a backfill for every existing row, to buy an exactness the search
  already delivers for the card the owner taps. If a real CFI→locator map is ever wanted, the web
  knows `section` and `fraction` at creation time and that is the ADR to write.
- **Searching the whole publication instead of the chapter.** A repeated phrase (`ADR-0076`'s
  measured case) returns the first occurrence anywhere; the chapter is the only narrowing the CFI
  can prove, so a hit outside it is ignored on purpose.
- **Making the phone paint CFI rows by resolving each one on open.** One native search per desktop
  highlight per open, serialized through a single `SearchIterator`, in front of the reader's first
  page. Listing a row with its chapter costs nothing, and the passage is one tap away.

**Consequences.**

- One drawer, one card, one button — on both readers. A row's place is a chapter or a page on
  whichever device it is read, and *Go to page* works for every row in the list.
- Measured by `mobile/test/reader.test.ts` (plain Node): `cfiSpineIndex` reads `/6/4`, `/6/2[chap01ref]`
  and `/6/8[chap04;b=2]` as 1, 0 and 3, and answers `null` for an offset position (`/4/2/2:0`), an
  odd itemref ordinal, a bare locator JSON and an unterminated CFI; `locatorForCfi` lands a
  `epubcfi(/6/4!/…)` row on the second chapter's first position and a `epubcfi(/6/6)` row on a PDF's
  third page; a spine index past the publication answers `null` and its card says `—`; and
  `searchQueryForExcerpt` refuses one word while cutting a long excerpt at 80 characters.
- The web's side is covered by the existing `e2e/app.spec.ts` row: an Android locator's card now
  reads `Ch. 1` where it used to read *From Android*, and still jumps and paints.
- What it does not deliver: a CFI highlight is still unpainted on the phone (`docs/ARCHITECTURE.md`
  gap 6), and the jump there lands on the passage only when Readium's search can find its excerpt —
  a highlight whose text the book no longer contains lands on its chapter instead.
