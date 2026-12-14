# ADR-0084 — A saved position reopens in its chapter, and the fraction only places the page

**Status** Accepted · 2026-12-12 · the phone's resume retired by ADR-0095 · amends ADR-0066 and
ADR-0072

**Context.** A position crosses the two engines as `{ cfi, dialect, fraction, section }`, and the
two engines do not compute `fraction` on the same scale. foliate weighs each spine section by its
**uncompressed** zip entry size; Readium 3.3.0's `EpubPositionsService` gives a section
`ceil(storedBytes / 1024)` positions from `ArchiveProperties`, which is the **stored (compressed)**
length. The same number therefore names a different chapter. In the fixture that pins this — 30,
10, 30 and 30 Readium positions against foliate's uncompressed shares of 10%, 45%, 10% and 35% —
the desktop's 0.50 sits inside section 1 on foliate's scale (10%–55%) and inside section 2 on
Readium's (40%–70%), and 0.67 is section 3 on foliate's (65%–100%) and section 2 on Readium's. On
the owner's books the worst case measured 7.3 points, about two chapters, and it is the report this
ADR answers: *"it sends me to 20% on the phone but it's not the same page, it sends me far away."*

Two smaller defects sit in the same path. `nearestPositionToFraction` answered the first position
when the scale said nothing: a list whose every entry carries `totalProgression: 0` (an older
client's or a hand-built list — Readium computes `(position - 1) / total`) makes every candidate
tie, and page one is "far away" by another route. And `fractionForLocator` wrote
`(position - 1 + progression) / positionsLength`, mixing a position index with a progression
relative to the resource, so the number the phone wrote was not the number
`nearestPositionToFraction` consumes; the phone's own position 4 read back as 5.

**Decision.**

- **`section` chooses the chapter; the fraction never does.** `section` is the spine index in both
  dialects and both engines agree on it (ADR-0077), so `resumeTargetFor(positions, saved, format)`
  takes the candidates whose `href` (fragment aside) is
  `readingOrderForPositions(positions)[saved.section]` and picks, among them, the position whose
  `locations.totalProgression` is nearest `saved.fraction` — the fraction now only places the page
  inside the right chapter. A PDF has one resource and one position per page, so its `section` is
  the page index on the wire (`positionIndexForLocator`) and the target is
  `positions[saved.section]`.
- **Every unplaceable section falls back, and nothing throws.** Empty positions is no target; a
  `section` that is not a finite non-negative integer, is past the reading order, matches no
  candidate, or names a page the document does not have answers
  `nearestPositionToFraction(positions, saved.fraction)`.
- **A scale that says nothing answers by proportional index.** `nearestPositionToFraction` keeps
  nearest-`totalProgression` (ties keeping the earlier entry) while the list carries at least two
  distinct finite values, and otherwise answers
  `positions[Math.round(clamped * (positions.length - 1))]` — never the first entry. One usable
  value is no scale either: it can only place itself.
- **`fractionForLocator` writes on the scale that reads it back.** `locations.totalProgression`
  (finite, clamped 0–1) comes first, so a whole-book position round-trips through
  `nearestPositionToFraction` exactly. The `(position - 1 + progression) / positionsLength` formula
  stays for a locator that carries no `totalProgression` — a selection locator, whose `progression`
  is relative to its resource — and a locator that carries `totalProgression` but no `position`
  never reaches the formula at all: the first field answers it.
- **The wiring stores the section beside the fraction.** `ReaderScreen` keeps a `resumeSectionRef`
  beside `resumeFractionRef`, set for a row this engine cannot open as a locator (a desktop CFI, or
  locator JSON that did not parse) and handed to `resumeTargetFor` in `handlePublicationReady`. A
  locator row still opens from its own locator as `initialLocation`, unchanged, and the arming
  rules that make an opening not a capture (ADR-0072) are untouched.
- **A legacy row may carry a position index in `section`.** Rows the phone wrote before ADR-0077
  hold the locator's index in the positions list, not its spine ordinal. They are not rewritten, and
  `resumeTargetFor` only sees a section on this path when the row is a CFI (always a genuine spine
  index) or a locator whose JSON did not survive; an index past the reading order falls back to the
  fraction, and the next capture corrects the field.

**Rejected.**

- **Keep resuming by fraction and hope the engines agree.** The scales differ by construction —
  compressed against uncompressed bytes — so they cannot agree, and the 7.3-point measurement is
  what the hope costs the owner: a chapter or two away from the page they were reading.
- **Jump to the chapter's first page.** The right chapter is not enough: two resumes minutes apart
  inside one chapter would land on the same page, and the owner would report being sent back instead
  of far away.
- **Store both fractions on the wire, one per engine.** Two fields named `fraction` are two truths
  to keep in sync, and a client still cannot compute the other engine's scale; the section already
  answers the chapter, and one fraction places the page inside it.
- **Trust `totalProgression` alone and ignore `section`.** A stored whole-book progression was
  written on the *other* engine's scale too, so it names a chapter no better than the fraction does;
  only the spine ordinal is shared.

**Consequences.**

- A saved position reopens in the chapter `section` names whenever the positions list reports that
  spine item (see *What is not fixed*). The page inside it is the nearest
  position on Readium's scale to the fraction, so that choice is at most one position away from the
  value it was given and never a chapter away; a fraction the phone wrote reopens on the exact
  position it came from, because `fractionForLocator` now writes the scale this reads. A fraction
  written on foliate's scale can still be a little off inside the chapter — it is a different
  measurement — but it no longer moves the reader across a chapter boundary. A fraction past that
  chapter's own Readium range, which is what a foliate-scale fraction can be, lands on the
  chapter's edge instead: the right chapter and the wrong page, never another chapter.
- `mobile/test/reader.test.ts` pins the ten: section beats fraction in both directions, the page
  inside the chapter, a PDF page and its fallback for a bad index, an unplaceable section falling
  back to the fraction, no positions, the all-zero scale answering by index, `totalProgression`
  preferred over the mixed formula, the round trip, a fraction past the chapter's own range
  landing on its edge, and the selection locator's fallback.
- **What is not fixed.** The web resuming a locator row by `goToFraction` is the other half of the
  same defect and is the next branch. And a pre-ADR-0077 phone row whose `section` is a position
  index keeps that number until it is written again.
- **What is not fixed: the reading order is derived, not the spine.** `readingOrderForPositions`
  names the distinct resources *the positions list reports* (ADR-0077), so an ordinal is shared only
  while that list covers the spine one entry to one. A spine item the list does not report — an
  entry whose stored length yields no position under the `ceil(storedBytes / 1024)` rule above, or
  one the spine lists twice, which the derived order dedupes — shifts every later ordinal. A
  `section` that lands on such a shift is placeable, so nothing falls back: `resumeTargetFor`
  answers the resource that index now names, further on than the chapter the owner meant, and only
  a publication whose positions and spine already agree says which chapter that was.
