# ADR-0039 — The shelf is a page, and the cursor is the last book it showed

**Status** Accepted · 2026-12-08 · closes the backlog's *The library pages, instead of one list*

**Context.** `GET /api/books` answered with every book, and `LibraryScreen` filtered that list in
memory. ADR-0019 shipped it deliberately and called server-side pagination "a later, measurable
decision"; this is the measurement.

At ten books the shape is free. At three thousand it is not. The old response is 683 KiB of JSON
for 3000 summaries, each carrying every author and tag; the browser parses it, holds it, and
re-runs a diacritic-insensitive scan over every book on every keystroke. On the 2 GB / 1 core VPS
that is the whole request budget for one shelf.

**Decision.**

- **The collection route is a page.** `GET /api/books` takes `q`, `format`, `genre`,
  `needsReview`, `sort`, `cursor` and `limit`; it answers `{ books, nextCursor, total,
  totalBytes, genres }` (`shared/books.ts`). `limit` defaults to 60 and the schema refuses more
  than 200 with a `400`, so the largest page the API advertises is the largest it answers (the
  repository clamps again as a second line, never silently as the only one). `needsReview` is a
  real boolean: `true` is *the books that need review*, `false` is *the books that do not* — a
  query parameter that means "no filter" half the time is a trap for the client that sends it.
- **The cursor is a keyset over `(added_at desc, id desc)`.** It is opaque base64url of
  `addedAt:id`, minted by the server and refused with `400` when it does not decode. The next page
  is `added_at < c.addedAt or (added_at = c.addedAt and id < c.id)`, which a composite index
  answers in place. Migration 7 adds that index, drops the single-column `book_added_at` its
  leftmost prefix replaces, and indexes the rail's `progress(updated_at)`.
- **One folding rule, two runtimes.** `shared/search.ts` is `foldForSearch` (NFD, diacritics
  dropped, lowercased, trimmed). The client filter uses it and `openDatabase` registers it as the
  SQL function `fold`, so the shelf a snapshot filters and the shelf a query answers agree, and
  `Sebald`/`SÉBALD`/`sebald` are one needle. `%` and `_` are escaped through `like … escape '\'`.
- **The `q` needle covers the fields the box promised.** Title, author names, subjects and genres
  (with `-` read as a space, so *science fiction* finds the genre). It is the same field set the
  client filter used, so moving it to the server did not quietly narrow the search.
- **The chips that select a set are the query.** Format, genre and `needsReview` cannot be answered
  over a page: filter page one and page two becomes unreachable. `offline` stays client-side,
  because "saved on this device" is not a server fact and sending the saved ids would make the URL
  grow with the device's state. A live page is the answer and is shown as it arrived: the client's
  copy of the predicates is for the two sets no request answered, the snapshot a cold boot shows
  and the books saved on this device, so it can never be stricter than the query that produced the
  page (a server hit the shelf dropped is the header contradicting the shelf).
- **The Offline shelf is the device's set, not a page of it.** The provider holds the detail each
  saved book was stored with, so the chip draws those books directly: a saved book older than page
  one is readable with the network off, and `Load more` (which a snapshot cannot offer) is not
  part of that shelf. The sentence above it counts the device's books, not the server's.
- **The reading rail is its own query.** `sort=reading` orders by the progress clock, unfinished
  only (`FINISHED_FRACTION`), and never pages: the rail is six books, and an old book read
  yesterday is not necessarily on the newest page. It also skips the count/sum and the distinct
  genre facet: the rail reads `books` and nothing else, and those two full-library scans would run
  twice on every shelf load for a plank of six. Its `total` is the plank's own length and its
  `genres` is empty.
- **The genre chip row is a facet, not the page's genres.** The response carries every genre the
  library holds, in `GENRES` order, so a chip does not appear only after loading page three.
- **The shelf appends on request.** A `Load more` button, keyboard reachable by construction, not
  an infinite scroll. The header counts the filtered total (`60 of 2,431 books`), not the page.
  Requests are guarded by a sequence id, so a slow answer for an abandoned search cannot overwrite
  a newer shelf; the search box is debounced 250 ms because a keystroke is not a query.
- **The snapshot is every page this device has seen, merged by book id.** `localStorage` keeps the
  union of the pages that were answered, newest first and bounded at 1000 books; a search or a chip
  adds its hits to it and never replaces it with its own page, because the page on screen is one
  query and the copy is the device's. An edit rewrites the one book where it sits, and a book saved
  for offline reading is written into the copy as it is saved, so the Offline chip can always find
  what the device holds. The count and the facets are recomputed on the device. A delete or an edit
  also trims the facet of a genre whose last carrier on the shelf it removed, because the next load
  is not guaranteed: a chip that outlives its books opens an empty shelf. The next load answers
  with the library's own facet again, unloaded pages included. A cold offline boot shows a shelf,
  not the whole library; the banner already says it is the saved copy (ADR-0031).

**Rejected.**

- **`LIMIT/OFFSET`.** The cost grows with the offset, and the order is `added_at desc`: importing a
  book at the top shifts every page by one, so a reader paging through the library sees a duplicate
  and misses a book. The keyset is anchored to the last row the client already holds.
- **Client filtering over the loaded pages.** It is the current shape with extra steps: the set is
  only correct while every page is loaded, which is the thing being removed.
- **Infinite scroll.** It hides the boundary, gives the keyboard nothing to press, and cannot say
  how much of the library is on screen. The button states it: `Showing 60 of 2,431`.
- **A server-side Offline filter.** The saved set lives in IndexedDB per device; the server would
  have to receive it on every request, which is device state in a URL.
- **FTS5 for the search.** A second schema, a tokenizer and a tokenised match semantics that is not
  the substring rule the client had. `like` over `fold` is the same rule, and the cost is measured
  below. It is the lever to pull when the measurement says so.
- **A folded `title`/`name` column maintained at write time.** Correct and indexable, but it adds a
  migration, four write paths to keep honest, and `%needle%` still cannot use an index. The page
  cursor is the part that needed the index; the search is a scan either way.
- **A window-function `count(*) over ()` in the page query.** One statement, but SQLite computes the
  whole window (and sorts it) to answer; the separate `count`/`sum` is the same scan without the
  sort, and the facet is one small `distinct` over tags.

**Measured.** `server/pages.test.ts` seeds 3000 books through `insertBook` and times the route with
`app.inject` on Node 24, on the VPS-class box this repository is developed on. The numbers are a
representative run; wall-clock varies by ±30% between runs on one core, which is why the assertion
is on payload, not on a stopwatch:

| Request | Books | Payload | Time |
| --- | --- | --- | --- |
| First page (`limit=60`) | 60 | 13.8 KiB | 27–35 ms |
| Second page (cursor) | 60 | 13.8 KiB | ~3 ms |
| Search (`q=measured book 1599`) | 1 hit | 0.3 KiB | ~60 ms |
| What this replaced (every row, authors and tags) | 3000 | 683.3 KiB | 30–48 ms |

The page is 49× smaller than the response it replaces, which is the number that matters: the
client used to parse 683 KiB and hold 3000 summaries to paint 60 covers. The first request also
pays its one-time warm-up; a warm page is ~3 ms. The count and the facet scan the library
on every request, and a search folds every row in JavaScript (no index helps a substring), so a
search is the one request that still costs tens of milliseconds at this size.

**Consequences.**

- The page cursor is settled: the index makes page *n* cost what page one costs, and an import at
  the top no longer shifts a page under a reader.
- Search is the slow request and the ADR names its ceiling: ~60 ms at 3000 books on one core. At six
  figures the next step is a stored folded column (or FTS5), not a different cursor.
- A cold offline boot shows the pages this device has seen, not the whole catalogue: a search adds
  its hits to the copy rather than replacing it, so the shelf survives a query. The banner says the
  catalogue is the saved copy, and `Load more` extends it when the network returns. Past 1000 books
  the copy keeps the newest, which is why a book saved for offline reading is written into it as it
  is saved.
- `server/pages.test.ts` walks 130 books through the cursor and asserts every book exactly once in
  `(added_at, id)` order; `e2e/app.spec.ts` seeds a shelf past one page, proves the first request
  is 60, searches for a book that was never loaded, presses `Load more` with the keyboard, and
  proves the search left the stored catalogue larger than it found it. It also proves the rest of
  the review's edge cases: a hyphenated subject found by two words, the chip of a genre whose last
  book was deleted, a renamed book's rail card, and a saved book older than the loaded page opening
  with the network off. The seeder is idempotent and the expected total comes from the route's own
  count query, so a CI retry of the serial group reads the same library instead of 140 fillers.
