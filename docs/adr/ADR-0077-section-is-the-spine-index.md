# ADR-0077 — `section` is the spine index in both dialects

**Status** Accepted · 2026-12-12 · amends ADR-0066 · the phone's derivation retired by ADR-0095

**Context.** ADR-0066 said `fraction` and `section` "mean the same thing in both dialects",
but only `fraction` did. The web writes `detail.section.current` from foliate, its spine index;
the phone passed the locator through `sectionIndexForLocator`, which matched the href against
`event.positions` and returned that entry's index. Readium reports one position per position,
not per resource, so on an EPUB of ~200 positions the first page after chapter three answered
140. The column is shared, so any future consumer of `progress.section` — a go-to-chapter, a
resume that falls back from `fraction` — would land on a wrong place for every phone-written
row, and the phone's own annotation card already said `Ch. 140` for a highlight in chapter
three.

**Decision.**

- **The phone derives the reading order from the positions it is given.** Readium's
  `PublicationReadyEvent` carries no spine list, but its positions are in reading order, so the
  distinct hrefs (fragment aside) in first-appearance order are the spine's own ordinals.
  `readingOrderForPositions` builds that list and `sectionIndexForLocator` answers a resource's
  ordinal in it, falling back to 0 for a resource the positions never covered.
- **The position index keeps its own name.** `positionIndexForLocator` is what the old helper
  actually computed; it is retained for the one place it is correct — a PDF, whose positions
  are its pages inside a single resource — and it never goes on the wire for an EPUB.
- **`sectionForLocator` is the wire rule.** The field is a spine index for an EPUB and a page
  index for a PDF, as `shared/reader.ts` states; progress capture and every label go through
  that one function, so a PDF page number does not become a spine index of 0.

**Consequences.**

- A spine item that carries no positions is absent from the derived order, so indices after it
  shift by one relative to foliate's. Readium exposes nothing better to match against, the shift
  is stable for a given book, and it beats a position count off by two orders of magnitude.
- Rows already written by the phone keep the numbers they were written with. Nothing reads
  `section` back today, and a locator row's place is its locator, not its section, so no
  migration rewrites them; the field is corrected from the next write onward.
- `mobile/test/reader.test.ts` pins both meanings: a locator maps to its resource's ordinal and
  not to its index in the positions list, an unknown href answers 0 without throwing, and a PDF
  still labels its pages.
