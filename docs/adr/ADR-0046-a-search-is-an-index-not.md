# ADR-0046 — A search is an index, not a scan; a page's totals are not a join

**Status** Accepted · 2026-12-02

**Context.** ADR-0039 made the shelf a page and left the price of that page in the open: the
header's `count`/`sum` and the genre chips read the whole library, and `q` folded every title,
author and tag **in JavaScript** (`fold` is a registered SQL function), so `fold(b.title) like
'%…%'` could never use an index. Measured under a load test on one pinned core with the library at
3,000 books (`perf/`, and the numbers below): a shelf page cost ~2.3 ms of CPU, a *search* cost
~107 ms, and the chip row scanned 9,000 links into a temp b-tree. On the documented VPS that is the
difference between a shelf that keeps up and a filter box that stalls the reader on every keystroke.

**Decision.**

- **`book_search`: one FTS5 row per book, over the folded text.** Migration 11 creates
  `create virtual table book_search using fts5(title, authors, tags, tags_spaced,
  tokenize = 'trigram')`. The trigram tokenizer is the reason for FTS5 here: it matches a
  *substring*, which is what the client's `includes` means, and it is the only index SQLite ships
  that can answer `%…%`. A stock FTS5 index (unicode61) matches tokens and prefixes — it would have
  changed the query language, not just its speed.
- **What is stored is what a search reads.** The columns hold `fold()`ed text, materialised once:
  title, authors joined with a newline (so a typed phrase cannot match across two authors),
  tags in the file's own spelling, and the same tags with `-` read as a space. Both spellings are
  what the old predicate did — `science-fiction` and `science fiction` are one tag to a reader
  (ADR-0039) — and the client's `searchableText` keeps its copy of that rule.
- **The needle becomes a phrase.** `MATCH '"…"'`, with the one reserved character (`"`) doubled, so
  a space stays part of the substring instead of turning into an AND, and a quote in a title is a
  character. Below three characters a trigram has nothing to match, so the needle falls back to
  `LIKE` over the *same folded columns*: one scan of the index's own rows, still no JavaScript per
  row, and the same answer the old predicate gave (`%` and `_` stay literal, ADR-0039).
- **Triggers, because the index is the schema's promise.** `after insert/update of title/delete`
  on `book` and `after insert/delete` on `book_author` and `book_tag` keep one row per book. The
  cheaper alternative — recompute the row in the repository after each write — was implemented and
  measured first, and it broke a smoke test that writes rows straight into `book`: a book posted
  into the table by anything other than the repository was simply absent from search, which is a
  silent failure. Writing `refreshBookSearch` into the two repository functions would have made
  the index a convention; a trigger makes it a fact. The price is stated below, and it is small.
- **A writer must open the database the app's way.** The triggers call `fold`, an application
  function (ADR-0039), so a connection that writes to `book`, `book_author` or `book_tag` must
  register it — `openDatabase` does. `e2e/app.spec.ts`'s filler seeder used a bare
  `new Database(...)` handle and now uses `openDatabase`; the `sqlite3` CLI would refuse the same
  writes, which is the cost of one folding rule instead of two.
- **The page's totals stop joining.** No filter reads `progress` (the rail returns before the
  totals), so the `left join progress` was a primary-key probe per book on every shelf load. It is
  gone; the count and the bytes are the same numbers.
- **The chip row gets the index it was missing.** `create index book_tag_tag on book_tag(tag_id)`
  turns the genre facet from a scan of every link into twelve `exists` probes.

**Alternatives considered.**

- **A stored `title_folded` column and `LIKE` over it.** Cheaper than folding per row, still O(n)
  per keystroke, and it only fixes the title: authors and tags are separate tables.
- **`unicode61` FTS5 with a prefix query.** Fast, and it changes what a user can type: the shelf
  would stop finding `migrants` in "The Emigrants", which is the behaviour today.
- **Rebuilding the index in the client.** The client already filters its snapshot; but the server's
  answer is what pages, counts and a fresh device read, and a substring over 3,000 books is the
  server's job.
- **An index on `fold(b.title)` (an expression index).** SQLite would need the function to be
  deterministic and the query to use the same expression — `like '%…%'` still cannot use it, so it
  buys nothing without moving to prefix matches.

**Consequences.**

- Search on one core, 3,300 books, 8 clients: **9.3 → 222 req/s, p50 838 → 33 ms**; the same shelf
  page **442 → 684 req/s** (p50 16 → 10 ms); `GET /api/books/:id` is unchanged at 2,395 req/s,
  which is what says the change touched only what it claimed to.
- An import pays for it, in the tail more than the middle: the **median** import of a 1 KB fixture
  went from 1.9 to 3.3 ms and the mean from 4.7 to 11.5 ms (3,300 fixtures, one commit per book:
  the trigram index keeps the writer busier when it checkpoints). A real book spends 30 ms or more
  hashing and parsing before the insert, so the index is a few percent of it — and a shelf page or
  a search pays none of it. The index costs ~0.4 MB per 3,300 books.
- The search contract is unchanged and tested: folding, diacritics, both hyphen spellings, subjects
  and genres, wildcards as literals, a needle under three characters, and — new — that an edit and
  a delete move the index with the book (`server/pages.test.ts`, 95 green).
- What is still O(library) on a shelf load is the header's `count`/`sum` over `book` (~0.2 ms at
  3,000 rows) and the first page's own keyset, which is O(page) by construction.
