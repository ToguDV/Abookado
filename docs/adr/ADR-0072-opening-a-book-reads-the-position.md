# ADR-0072 — Opening a book reads the position; a locator is listed by its text

**Status** Accepted · 2026-12-11 · the locator half retired by ADR-0095 · amends ADR-0023 and the
cross-engine half of ADR-0066

**Context.** Two bugs came from the same missing step.

The Android reader resumed from its own SQLite row and never asked the library what position
was stored. A book read on the desktop therefore opened on the phone at the phone's older page
(or at the start when the phone had never seen it), and the engine's first location report was
queued as a capture stamped `Date.now()`. The server's forward-only guard did exactly what it
was told: a manufactured capture newer than the desktop's won, and the desktop's progress
disappeared. The web had the mirror image for a locator progress: it opened at the text start,
queued that relocate, and only then jumped to the saved fraction. A reader must not write a
position nobody moved to.

The second bug was not on the server. A note made on Android stored a Readium locator with
`dialect: 'locator'`; the web filtered every locator row out of its list, so the note looked
unsaved. The row, its excerpt, its colour and its note were all in SQLite on the server. The two
engines do not share a position string (ADR-0066), but they do share the selected text.

**Decision.**

- **A position is read before it is written.** Both readers fetch `GET /api/books/:id/progress`
  before opening the file. Android reconciles the library's row with its SQLite row by capture
  time: an unsent queued write captured later is kept, a queued write the library has outlived is
  dropped (the server would refuse it), and a newer library row is adopted under the capture it
  was written with. The response now carries that capture as `capturedAt`; `updatedAt` remains
  the server's arrival clock, and an older client that ignores the new field is unaffected.
- **Opening is not a capture.** Android remembers the location events the engine emits before the
  publication is ready (and the publication's first position), ignores them afterwards, and skips
  a reflow whose locator key is unchanged; the first write is a real move. The web arms progress
  only after `init` and the locator-fraction jump have landed. A read-only open writes nothing.
- **A locator annotation is listed, not hidden.** The web no longer filters `dialect: 'locator'`
  out. It marks the card *From Android* and paints it by finding the locator's
  `text.highlight` (with `before`/`after` as context) in the section's document and deriving a
  CFI in memory with `getCFI(index, range)`. A jump uses that CFI; when the text no longer
  matches, it falls back to `locations.totalProgression` and then to the chapter href. A row that
  cannot be placed is still listed, labelled; it is never painted on the wrong sentence.
- **The phone keeps its honest half.** A CFI annotation is still listed labelled *Created on the
  desktop reader* and not painted; its note text is now editable because that is a `PATCH`, not a
  position write.
- **The note UI matches the sheet's.** The mobile reader draws the reader toolbar and its panels
  with Lucide icons (`lucide-react-native` over `react-native-svg`), a progress readout, a
  bookmark toggle, settings and TOC sheets, and annotation cards with kind icons, filter chips,
  *Not synced*, edit and delete. The composer caps text at the web's 2,000 characters, and a
  selection locator is serialized within the route's 4,096-character ceiling by capping its
  context first and dropping it second — never by truncating JSON into something unparseable.

**Consequences.**

- Opening a book on either client no longer changes its stored position. The first write after
  the last device read is the one the owner actually made, so a two-device library converges on
  the position the last person read, not on the last person to open the book.
- Cross-engine annotations are one-directional: Android→web is listed, jumpable and painted;
  web→Android is listed and editable but not painted. Gap 6 in `docs/ARCHITECTURE.md` is narrowed
  to the direction that is still missing, and the backlog's item 6 says so.
- The derived CFI is memory only: no second position is written to the server, so a book edited
  outside the library falls back to the fraction instead of carrying a stale mapping.
- `progress` gains one optional wire field (`capturedAt`), the server suite pins its round trip,
  `mobile/test/offline.test.ts` pins the adoption rules, `mobile/test/reader.test.ts` pins the
  locator key, serialization cap and decoration filter, and `e2e/app.spec.ts` creates a locator
  row through the real route and proves the web lists, labels and jumps to it.
