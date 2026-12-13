# ADR-0075 — A blob is deleted only when no row names it, and an orphan is reclaimed by a pass

**Status** Accepted · 2026-12-13

**Context.** `docs/ARCHITECTURE.md` promises that the data directory is exactly the library. Three
code paths quietly broke that, and none of them reported anything.

The upload renamed its bytes onto a content-addressed path (`books/<xx>/<sha256>.<ext>`) *before*
it inserted the row, and only a `SQLITE_CONSTRAINT` was treated as "the bytes are already a book's".
Any other failure fell through to the cleanup line and unlinked that path. The same 89 MB PDF posted
twice — two tabs, a client retrying a slow upload — reaches `moveIntoPlace` with one digest: request
A's insert commits, request B's insert then fails for a reason of its own (`SQLITE_FULL` on a 2 GB
volume, `SQLITE_IOERR`, a timeout past `busy_timeout`), and B deletes the file A's row points at.
The loss is permanent because the dedupe is what follows: a re-upload stops at `findBookByHash`,
answers `duplicate: true` and writes no bytes, so `GET /api/books/:id/file` answers 404 for ever and
the only repair is deleting the row by hand.

`covers:cap` rewrote the library while the server served it. It read every row once, read and
re-encoded the files, and then ran an unconditional `update book set cover_path = …,
custom_cover_path = …, cover_version = cover_version + 1 where id = ?` — no comparison against what
it had read, `await`s in between. An owner uploading a jacket in that window had it silently
reverted: the pass wrote a capped copy of the *old* picture and pointed the row back at it, bumping
the version so the client dutifully re-fetched, while the owner's file was left as an orphan. The
same pass wrote directly onto the live path, so a `GET /cover` during it could read half a JPEG.

`removeFiles` turned every unlink failure into success. `DELETE /api/books/:id` commits its
transaction and only then unlinks, so a volume remounted read-only, a permission changed by a
restore, or `EIO` left the bytes on the volume while the route answered `204`. A crash between the
commit and the unlink does the same. Nothing ever looked: no `readdir` over `books/` or `covers/`
existed anywhere in `server/`. On a small VPS a few of those are what an import runs out of room on
— and `ENOSPC` is one of the errors that ran the destructive path above, so a silent leak turned
into a lost book.

**Decision.**

- **A request deletes only a path no row names.** On any failure after the rename, the upload asks
  `findBookByHash` for its digest and answers the existing book as `duplicate: true` when one is
  there; only a digest the table does not carry is unlinked. The roles are the same for every
  error, not just a constraint: a path is content-addressed, so "my bytes" and "its bytes" are the
  same file. The cover written beside it follows the same rule (it can only be unreferenced when
  no row carries the digest).
- **An unlink that is refused is reported.** `removeFiles` returns the failures that are not
  `ENOENT` — a missing file is still the desired state — and every route logs them at `warn` and
  still answers what its transaction decided. A `500` after a committed delete would report a
  removal that happened as one that did not.
- **The cap pass updates the row it read, or leaves it.** The row's pair is re-read before anything
  is written, and the `update` is conditional
  (`where id = ? and cover_path is ? and custom_cover_path is ?`; SQLite's `is` is the null-safe
  comparison a column that may be null needs). `changes === 0` means the columns moved under the
  write: the row is left as the owner put it, the report counts it as skipped, and what the pass
  wrote is removed again — unless the row still names that path, which it does when the extension
  did not change and only the owner's column moved: there the capped bytes are the honest
  outcome and deleting them would take a book's own cover. Files are written through
  `replaceBytes`, which stages in `tmp/` and renames, so no reader ever sees a half-written
  jacket.
- **`npm run gc` is the pass that looks.** `findOrphans` reads `books/` and `covers/`, subtracts
  every path the table stores and answers what is left, with its size. It reports by default and
  deletes only with `--delete`, and then only a blob older than `ORPHAN_MIN_AGE_MS` (15 min): an
  import renames its bytes into place and inserts the row after, so a younger file may be a book
  that is not committed yet. The window it guards is milliseconds; the rest is slack.

**Consequences.**

- A failed upload can no longer take a committed book's file with it, and a duplicate answer always
  has bytes behind it: re-posting the same file is the repair, not a hand-written `delete from
  book`.
- The pass that remakes a cover under a new policy is now safe to run on a live server: an upload
  that lands mid-pass wins, and the run says how many it left alone. What it cannot do is see the
  upload coming — it writes the capped bytes first and takes them back, which costs one re-encode
  and, for a jacket capped in place, leaves the smaller file the row already names.
- A refused unlink is visible in the log and reclaimable, so a read-only volume shows up as a
  warning line before it shows up as `ENOSPC`. `npm run gc` is read-only by default because the
  table is the authority and deleting is the one irreversible thing here.
- `server/books.test.ts` pins the four: an insert that fails after the rename leaves a committed
  row's file (and the route answers `duplicate` with a readable file), `removeFiles` reports a
  non-`ENOENT` failure instead of swallowing it, the cap leaves a jacket whose columns moved under
  it (taking back what it wrote unless the row still names that path), and the gc listing names a
  blob no row carries while the book and its cover are not named.
- **What is not fixed.** A crashed upload can still leave a file in `data/tmp/`, which the pass does
  not scan; and a file deleted behind the server's back is a row with no bytes, which no pass can
  repair — `gc` removes what nothing names, it never invents a file.
