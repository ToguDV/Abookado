# ADR-0038 — A genre is a closed set derived once, and the owner can overrule it

**Status** Accepted · 2026-12-07 · closes the backlog's *Genres* item

**Context.** `tag.kind` accepted `genre` from the first schema and nothing wrote it. Browsing was
therefore by subject, which is free text: a BISAC path (`Fiction / Fantasy / Epic`), a publisher's
own vocabulary, sometimes a single word. Two files that mean the same thing say it differently, so
a filter built on subjects cannot be a set of stable chips. The alternative, letting the file write
whatever genre it likes, moves the problem instead of solving it: the chip row then grows with the
library and every spelling becomes a separate shelf.

Subjects also cannot be reused as genres. They are the file's claim about the book, they are quoted
in the drawer and searched as written, and collapsing them into a vocabulary loses exactly the text
the reader may want to see.

**Decision.**

- **The set lives in `shared/books.ts`.** `GENRES` holds twenty entries in canonical order, `Genre`
  is derived from it, and `isGenre` is the only guard. Order is part of the contract: it is the
  order genres are stored, sent and painted in.
- **It is closed on the wire.** The `PATCH` body schema enums the same list and caps it at five, so
  an unknown genre is a `400` rather than a new tag row; the repository also skips a stored `genre`
  tag that is no longer in the set when it builds the response, so an older library cannot smuggle
  one onto the wire.
- **The importer derives it, once.** `server/import/index.ts` keeps the cleaned subjects and passes
  them to `genresFromSubjects` (`server/import/genres.ts`). That function is a rule table over
  segments: BISAC's `/` is a separator (also `;`, `|`, `,`, `\`), each segment is lowercased and
  word-matched, the matches are deduplicated, sorted by `GENRES` and capped at five. It is pure and
  has no I/O, so the table is testable on its own.
- **Compound subjects never leak into their parts.** `Science Fiction` is fiction and science
  fiction, not science; `Historical Fiction` is fiction and historical fiction, not history; a
  juvenile subject is fiction and children. Nonfiction and fiction are exclusive in both
  directions: `Nonfiction`, `Non fiction`, `Non-fiction` and `Juvenile Nonfiction` all give
  `nonfiction`, and `fiction` standing alone gives `fiction`.
- **Subjects are never rewritten.** They are stored verbatim (deduplicated, cleaned, capped at
  twenty) under `kind = 'subject'`, genres under `kind = 'genre'`, and a replacement touches one
  kind only: a genres `PATCH` leaves the subjects alone and a subjects `PATCH` leaves the genres
  alone. The two namespaces are separate rows in the same `tag` table.
- **The owner overrules the table by hand.** `EditBookDialog` offers the set as checkboxes, stops at
  five, and sends `genres` only when the owner actually changed it. Every other field of that patch
  existed before genres did, so it is safe to send from a stale copy; the genre list is a
  replacement, and a replacement of `[]` from a copy that merely predates genres would delete the
  server's set.
- **A genre gap is not a review signal.** The drawer says the book has no genre yet; the word
  **Unclassified** stays bound to `needsReview` (ADR-0028), because a reader who is shown one and
  presses the other must not find an empty shelf.

**Rejected.**

- **Free-text genres stored beside subjects.** The chip row becomes the library's vocabulary, which
  is what the free-text subjects already were; nothing could be validated, and no two imports of
  the same book would agree.
- **Deriving genres at read time from the stored subjects.** Cheaper, and wrong twice: a rule change
  would silently reclassify a library without anyone importing anything, and the owner's hand pick
  would have to live somewhere else anyway, so the derived list would need a precedence rule over
  it. Deriving once at import makes the stored row the truth.
- **Reusing `subject` rows for genres.** One namespace for two kinds, and `Fiction` as a subject
  would become indistinguishable from the genre, including in the drawer that shows the file's
  wording.
- **A `genres` text column on `book`.** It is a set with a filter and a facet, and `book_tag` plus a
  `kind` already models it; a comma-separated column cannot be indexed, renamed or deleted cleanly.
- **Anchoring nonfiction to the whole segment.** The first table did, and the asymmetry was
  measurable: `Nonfiction` read as nonfiction alone while `Non fiction` and `Non-fiction` read as
  both genres, and `Juvenile Nonfiction` lost nonfiction altogether. It is now one rule per side of
  the pair, with the exclusion carried by a lookbehind.
- **Normalising an old catalogue snapshot to `genres: []`.** It erases the difference between
  "unknown" and "the owner chose none" at the boundary where the copy on this device is read, and
  the edit dialog would then be entitled to delete a set it never saw.

**Consequences.**

- A wrong subject costs a genre, never the subjects: the owner fixes both in the drawer, and the
  file's wording stays on screen.
- Adding a genre is an edit to `shared/books.ts` and, usually, one rule in the table. The `PATCH`
  enum, the cap and the fallback in `genresFromSubjects` move with the constant; there is no second
  list to forget.
- The five-genre cap is enforced twice, in the table and in the body schema, because the owner can
  pick by hand where no file text is involved.
- A catalogue snapshot written by a shell that predates genres has no `genres` field at all. The
  snapshot type says so (`SnapshotBook`), every read falls back with `?? []`, the drawer says
  **No genre yet.**, and the dialog does not send the field, so a stale copy cannot delete the set.
- The regression is measured, not asserted: `server/genres.test.ts` covers the spellings, the
  compound subjects and the cap, `server/books.test.ts` imports real EPUBs and proves a replacement
  touches one tag kind only, and `e2e/app.spec.ts` edits a book whose genres the client never saw
  and proves the server's set is unchanged.
