# ADR-0026 — The list carries the reading position, and the shelf is the sheet's

**Status** Accepted · 2026-11-30

**Context.** The library showed where every book was, except where the reader had left off: the
catalogue list carried no position, so the only way to resume was to remember the title. The sheet
already had the answer — `Shelf`, `BookCover` with a progress bar, `ContinueReadingCard` — and
none of it was mounted (ADR-0025). The rail also exposed the gap that made the shelf useless for
real books: its covers were generated only, while the app paints the file's own jacket on top.

**Decision.**

- **`progress` and `lastReadAt` join `BookSummary`.** One `left join progress` in `BOOK_SELECT`,
  so the rail is part of the same list request rather than N calls to
  `GET /api/books/:id/progress`. `lastReadAt` is `progress.updated_at` — the server clock that
  ADR-0023 already defines as "when this position was accepted", which is what "most recently
  read" means here.
- **Never opened is `null`, not `0`.** A book with no progress row is not a book at 0%; it is a
  book you have not opened. The rail filters `progress !== null`, and 100% is not "unfinished":
  the threshold is `>= 0.995` (one page from the end is finished often enough).
- **The rail is `Shelf`, extended — not a second shelf.** `BookCover` gained `coverSrc` (the
  generated jacket stays behind the image as the fallback, ADR-0019) and `Shelf` gained `ShelfBook`
  = `LibraryBook & { coverSrc?: string }` plus `onAction`, because its "Full shelf" link was
  rendered with no handler. This is ADR-0025 exercised, not restated.
- **`app/components/LibraryCover.tsx` is gone.** It was `BookCover` plus the overlay image; once
  `BookCover` owns `coverSrc`, keeping it would be the second implementation ADR-0025 forbids.
  `BookCard` and `BookDrawer` mount `BookCover` directly.
- **The rail steps aside while searching.** A query is about the grid; resuming is not a search
  result. Filters do not hide it — they are about the catalogue, not about the shelf.
- **The grid stays the library layout.** The rail is additive: it holds the books you are *in*,
  the grid holds the books you *have*.

**Consequences.**

- One list request, no extra round trip, and the payload grows by two fields per book.
- `BookDetail` inherits both fields for free; `insertBook`/`updateBook` return through `getBook`,
  so an import or an edit answers with the current position without a second read.
- The sheet now shows an image it did not have before, through a palette-built data URI in the
  specimen: `BookCover`'s fallback is exercised without an external request.
- A finished book disappears from the rail with no "read again" affordance yet. That is the next
  gap, and it belongs to the rail, not to a new component.
