# ADR-0086 — A locator reopens on its chapter; another engine's fraction never places it

**Status** Accepted · 2026-12-12 · completes the web's half of ADR-0084

**Context.** ADR-0084 settled the phone: a saved position reopens in the chapter `section` names,
and the fraction only places the page inside it. The web was left resuming the other dialect with
`await mounted.goToFraction(savedProgress.fraction)`, and the two engines do not compute that
number on one scale — foliate weighs a spine section by its **uncompressed** zip entry size,
Readium 3.3.0's `EpubPositionsService` by a resource's **stored (compressed)** length. Measured on
the owner's books the same fraction named a chapter one to two away, so the desktop re-opened a
position the phone had captured somewhere else entirely. A foliate-scale fraction a web row stored
before ADR-0084 is off in the other direction by the same amount.

The locator the row already carries has the material that does cross, and the web was reading it
for annotations. `app/lib/reader/locator.ts` holds `parseReadiumLocator` and
`locatorSectionIndex(ids, href)`, which matches a Readium href — relative to the package — against
foliate's section ids — relative to the zip root — exactly and then by path suffix. And the
locator's `locations.progression` is, by Readium's own interface, a fraction **of that resource**,
which is exactly the anchor foliate's paginator takes for a section.

**Decision.**

- **A new pure resolver: `locatorResumeTarget(locator, ids, section)` in
  `app/lib/reader/locator.ts`**, answering `LocatorResume` — `{ index, anchor }`, the shape
  `view.js`'s `resolveNavigation` returns and its `init` hands to `this.renderer.goTo(resolved)` —
  or `null`. The file stays pure: no DOM, no engine import, so the screen can ask it before it has
  an engine and the smoke suite can pin it without a browser.
- **The chapter is the href's; the ordinal is the fallback.** `index` is
  `locatorSectionIndex(ids, locator.href)`; when that answers `-1` the resolver takes `section` if
  it is a finite integer inside `ids` — the spine ordinal both engines agree on (ADR-0077) — and
  otherwise answers `null`, a row nothing in this book can place.
- **The place inside the chapter is `locations.progression`, clamped to 0–1, and `0` when
  absent.** Not `totalProgression`: a whole-book number was written on the other engine's scale
  too, so it names the chapter no better than the fraction does (ADR-0084), and
  `locatorTotalFraction`'s comment already says why it is not a jump target.
- **The resume is `await mounted.renderer.goTo({ index, anchor })` in `ReaderScreen`**, after
  `init`. It is not a new engine surface: `view.js`'s own `init`, `goTo` and `goToFraction` all end
  in `this.renderer.goTo(resolved)`. `mounted.goTo` cannot carry this shape — it resolves a CFI, a
  whole-book fraction or an href, and would try `book.resolveHref` on a `{ index, anchor }` object —
  and `goToFraction` is the call whose number is on the wrong scale. `FoliateRenderer` gains the
  `goTo` it always had, a page index and its place.
- **`goToFraction(savedProgress.fraction)` survives as the fallback, and only as that**: behind the
  resolver answering `null`, under its existing `fraction > 0` guard. It is all that is left for a
  row whose locator JSON did not parse, or whose href and ordinal both miss.
- **Nothing else moved.** The CFI branch, `progressArmed` and the arming rules that make an opening
  not a capture (ADR-0072), the phone, the server, `shared/` and the database are untouched: what
  changed is which engine call places a locator row.

**Rejected.**

- **Keep the fraction and clamp it into the chapter.** Clamping invents a scale nobody stored: the
  number is a whole-book position on Readium's weighing, and rewriting it into foliate's range
  answers with a page that looks considered and is wrong. The locator's own progression is the
  place the phone meant, in the chapter the phone meant.
- **Convert Readium's progression into a CFI and resolve that.** A CFI describes a position in
  foliate's own document tree and there is no honest mapping from another engine's fraction to one;
  building it would mean loading the section anyway, and then guessing at the page inside it. The
  renderer's anchor is the same idea with the engine doing the work.
- **Search the book for the locator's `text.highlight`.** That is what places an Android
  *annotation* (ADR-0076), and it is right for a passage: one sentence has to be found where it
  lives. A whole-book resume has no excerpt to find, and a book with no text on the page it opens
  (a cover, a plate) has nothing to search.
- **Trust `section` first and the href as the fallback.** The ordinal is the field that shifts: a
  spine item Readium's positions do not report moves every later one (below), and a row written
  before ADR-0077 holds a position index in the field. The href is a string this book can be asked
  about; it is the stronger witness.

**Consequences.**

- A locator progress reopens in the chapter its href names and lands on the page its own
  progression puts it on, on either engine's weighing: the fraction is no longer consulted at all
  for a row the resolver can place. The book still opens at the library's row and still writes
  nothing (ADR-0072) — the resume is one `renderer.goTo`, and the first capture is the first move
  after it.
- `e2e/app.spec.ts` pins it twice. The node-side row, `a locator's chapter comes from its href,
  never from the fraction`, holds the resolver's five: an href naming chapter three beats a
  `section` of 0; an href this book does not have falls back to `section`; an ordinal outside the
  spine (past its end, negative, fractional, or in a book with no sections) is `null`; the anchor
  is `progression` clamped at both ends and `0` when absent; `totalProgression` is never the
  anchor. The browser row, `a locator resume opens the chapter its href names, not the one its
  fraction does`, seeds the row the phone would write — `dialect: 'locator'`, `href` in the last
  chapter of the fixture, `section: 0` and `fraction: 0.01` (both naming chapter one, as a
  pre-ADR-0077 row does), `progression: 0.5` — opens the book, and asserts the engine's own
  heading is `Chapter 3` and the readout has passed 60%. With the fraction jump in place it opened
  on `Chapter 1`, which is what the red run showed.
- **What is not fixed: the shifted ordinal needs the href on the wire.** `readingOrderForPositions`
  derives the order from the positions list (ADR-0077), and a spine item that list does not report
  — an entry whose stored length yields no position, or one the spine lists twice — moves every
  later ordinal. The web now answers that with the locator's href, which is why this branch does
  not need the ordinal to be exact; a row whose href this book does not have still trusts the
  ordinal. Slice 3 puts the href on the wire for progress, so a row carries its own chapter to
  every client.
- **What is not fixed: a row with no locator JSON.** A `dialect: 'locator'` row whose `cfi` does
  not parse as a locator, or whose href and ordinal both miss, still resumes by `goToFraction` —
  the defect this ADR answers, kept as an honest last resort rather than widened into a chapter it
  cannot prove.
- **What is not fixed: the page inside the chapter is approximate.** The anchor is Readium's
  progression through the resource; foliate lays the same resource out at its own text size, so the
  page is the fraction's page and not necessarily the sentence's. It stays inside the chapter, which
  is what this branch promises, and a passage is placed by its text instead (ADR-0076).
