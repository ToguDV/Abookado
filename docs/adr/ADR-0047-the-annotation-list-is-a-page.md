# ADR-0047 — The annotation list is a page, and the cursor is the order

**Status** Accepted · 2026-12-02

**Context.** `GET /api/books/:id/annotations` answered every live row for a book. That was a
reasonable read of "the reader paints all of them" while a book carried dozens: the drawer is a
scroll, and the client needs every highlight on open. The load test found the shape's ceiling —
24,000 annotations replayed onto a handful of books dropped the route from 3,092 to 1,304 req/s and
turned one answer into megabytes. Measured with 10,000 annotations on one book, on one pinned core:
**2.2 MB and 32–46 ms per request**, every time a device opened the book, and the whole payload was
parsed on the device.

**Decision.**

- **A page, with a keyset cursor over `(created_at, id)`.** Two annotations can share a capture
  time, so the order needs a tiebreaker, and the annotation's own id is the one to name: a
  client-minted v4 UUID is immutable and unique, where the rowid is an internal number `VACUUM`
  renumbers — a cursor outliving one would skip or repeat rows. The comparison is a row value
  (`(created_at, id) < (?, ?)`), which is what lets SQLite *seek*; the `or` form it replaces
  scanned from the top of the book. Migration 12 rebuilds `annot_live` as
  `(book_id, created_at desc, id desc) where deleted_at is null`, and with it a page costs
  0.15 ms whether it is the first or nine thousand rows in — measured before (0.27 → 0.90 ms with
  depth, plus a temp B-tree for the last term of the order) and after.
- **200 by default, 500 at most, and `limit=9999` is a 400.** The page is for the drawer and the
  reader's first paint; an answer nobody bounded is how a single book becomes a memory problem.
  The client asks for the ceiling, so ten thousand annotations are twenty round trips and not
  fifty.
- **The client walks the pages, not the components.** `app/lib/api.ts#listAnnotations` keeps its
  signature (`Promise<ReaderAnnotation[]>`) and loops over `nextCursor`, so `ReaderScreen` and the
  offline copy neither know nor care. Rows are collected in a `Map` by id: a walk that overlaps a
  revival — which moves a capture time, and with it the row's place in the order — still hands the
  reader one row per annotation. A cursor that repeats itself ends the walk: the server never mints
  one, and a loop that cannot terminate must not be discovered in the field.
- **A cursor this server did not mint is a `400`**, exactly as the shelf's is (ADR-0039) — page two
  of an order that does not exist is not an empty page. The cursor carries the book it was minted
  for, so a cursor from another book is a `400` too rather than page two of a different order.
- **Tombstones stay invisible and do not disturb a walk.** The `deleted_at is null` filter is
  unchanged (ADR-0040), so a row deleted between two pages is simply absent from the second: it is
  never resurrected and it never shortens a page with a gap.

**Alternatives considered.**

- **`LIMIT`/`OFFSET` paging.** Simple, and wrong under the one writer this table has: an annotation
  created (or swept by a replay) while a device pages shifts every later offset, so a row is served
  twice or not at all.
- **A hard cap with no cursor** (`limit 500`, silently). Cheapest, and it hides highlights: the
  reader would paint a book's first 500 and not the rest, with nothing on screen to say so.
- **Leaving it unbounded and relying on "nobody has that many".** The queue makes that false: an
  offline device replays creates until it reconnects, and the list is the read side of that queue.

**Consequences.**

- The same 10,000-annotation book answers in **3.2 ms and 44 KB** (200 rows) instead of 32–46 ms
  and 2.2 MB; the device still ends up with all 10,000 rows, fifty bounded answers of 200 (twenty
  at the 500 ceiling the client asks for).
- The wire type gained `nextCursor` on `AnnotationListResponse`, and the route gained `cursor` and
  `limit` — a client that ignores the cursor sees the newest 200, which is what a stale shell gets
  for free rather than a broken screen.
- `server/reader.test.ts` walks 460 annotations including capture-time ties across page boundaries,
  asserts every row appears exactly once, that a tombstone on the page it belonged to neither
  resurrects nor shortens it, and that a malformed cursor, a cursor from another book and a
  too-large limit are all `400`.
