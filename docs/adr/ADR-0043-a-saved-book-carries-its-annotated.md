# ADR-0043 — A saved book carries its annotated set, and every accepted write keeps it current

**Status** Accepted · 2026-12-01 · the web half retired by ADR-0064; closes the reading half of
gap 1, narrows ADR-0040's *The annotation list is still not snapshotted* bullet

**Context.** ADR-0023 and ADR-0040 gave a reading position a snapshot on the device, so an offline
open resumes where it stopped. Annotations got none, and the reason recorded in ADR-0040 was
convergence: two devices on one book agree at the moment the network returns, and that moment is
when the server's list is read. That is true about *agreement* and it does not answer what an
offline open should **draw**. What it drew was `pendingAnnotations(bookId)` — the creates this
device had not managed to send yet. So a reader who had highlighted the book for a year, saved it,
and opened it on a train found a drawer that listed nothing, or listed only the one highlight they
made in the last few minutes. The rows were not lost; they were on the server, which was exactly
the thing that was not there.

ADR-0031 refused to cache `/api/*` because a stale answer can be mistaken for a fresh one. That
rule is about the *library's* answers. What an offline open needs is not the library's answer but
the device's own record of a set it edited itself, and it is drawn only when the library cannot be
asked at all.

**Decision.**

- **The copy is a third object store beside the bytes.** `library-offline` goes to version 2 with
  `annotations`, keyed by book id, holding `{ bookId, savedAt, annotations }`. The upgrade only
  creates the store; `bytes` and `meta` are untouched. Why IndexedDB and not `localStorage`: a row
  carries a CFI capped at 4096 characters, an excerpt and a note at 4000 each
  (`server/reader/routes.ts`), so one well-annotated book is hundreds of kilobytes — and
  `localStorage` already holds the catalogue copy (up to 1000 books) and three queues, where a
  write that does not fit fails silently and takes the shelf with it.
- **Only a saved book has one.** An offline open needs the bytes, so a copy for a book that is not
  on the device has no reader to show it to. `deleteOfflineBook` drops the copy in the same
  transaction that drops the bytes. `rememberAnnotations` therefore writes nothing when the book
  has no `meta` row.
- **Saving reads the list.** `save()` calls `listAnnotations` once, after the bytes land and best
  effort: saving a book is a promise to read it offline, and reading it includes the highlights it
  already has. A list that cannot be read does not fail the save — the bytes are the promise, the
  copy is its detail.
- **The copy is replaced by the server's list on every successful read**, never merged with it.
  The library is the truth for that book and this device's queues are merged at read time, so
  writing them in would double them.
- **Every write the library accepted is mirrored into it**: a create answered `201`, a note patch
  answered `200`, a delete answered `204` or `404`, the flush's own creates and deletes when the
  network returns, and a `409 deleted` removes the row. Without that, the copy would be stale by
  exactly the changes the owner had just made on this device, which is the same lie one screen
  further in.
- **The list the drawer shows is one function**: `mergeAnnotationList(stored, queued, removing)` —
  the library's answer (or the copy when it cannot answer), plus the creates still waiting, minus
  the removals this device has already decided, newest first by `createdAt`. The online read and
  the offline read use it, so the two paths cannot disagree about what a queued delete means.
- **No wire change and no server change.** Tombstones still do not cross the wire (ADR-0040): the
  copy holds live rows because that is what the list route answers with.

**Rejected.**

- **`localStorage`, beside the position.** Simpler to read synchronously and wrong to size: the
  rows are the largest thing the app would put there, and a full store breaks the catalogue copy
  that makes a cold offline boot possible at all.
- **Caching `GET /annotations` in the service worker.** It is what ADR-0031 forbids, and it would
  not work: a cache answers the URL, and the drawer needs the queued create added and the queued
  delete subtracted. The merge has to live where the queues are, which is the app, not the worker.
- **Writing the copy only from the reader's online read.** Then a book saved first and opened for
  the first time on a train still shows an empty drawer — the exact complaint. The save is the
  moment the owner asked for this.
- **Snapshotting every book the device has ever opened**, bounded by count like the catalogue
  copy. The copy of a book whose bytes are not here can never be drawn, so it is a record of a
  promise nobody made; the shelf filter `Offline` and the saved bytes already say which books
  those are.
- **Merging the queues into the copy at write time.** A create that later answers `409`, or a
  delete a `4xx` refuses, would then need a removal path from two places. Copy equal to the
  server's list keeps one owner for each fact.
- **Saying the copy's age in the drawer.** The panel is a sheet component with a specimen, and a
  banner is a visual change that belongs in its own PR with its own specimen; the toasts already
  say when a row is on the device only.
- **A vector clock or a CRDT set.** Rejected in ADR-0040 and still rejected: an id has one writer,
  and the only cross-device question left is whether it exists.

**Consequences.**

- An offline open of a saved book draws the drawer it had at the last read: the highlights, notes
  and bookmarks the owner made in it, with no *Not synced* badge — they are in the library, the
  library is simply unreachable — plus whatever this device is still waiting to send.
- The lie that remains is bounded by the last read: a row another device deleted while this one was
  offline is shown until the network returns, and then it goes without a toast (a `409` only
  reaches the device replaying a create). Drawing nothing was the bigger lie; the copy is never
  presented as fresher than its `savedAt`.
- The device pays one object store sized by the books it saved, dropped with them. The VPS pays
  nothing: no route, no column, no query, no background job.
- Everything written to the copy is best effort. A full disk or a private window costs an offline
  open some rows and never the reader: nothing in the copy can throw into `loadAnnotations`.
- **Measured, and by which test.** `e2e/app.spec.ts` *a saved book opens offline with the
  annotations it already had* highlights a passage online, saves the book, kills the network and
  reboots the shell from the worker: the drawer lists that row with no *Not synced*; a second
  highlight made offline sits beside it with the badge; deleting the first with no network holds
  across a cold offline boot, because the copy lost the row and the queued tombstone is
  subtracted; reconnecting flushes both and leaves one live row under the id the device minted;
  deleting that one online and going offline again leaves the drawer empty. Removing the copy from
  `loadAnnotations` fails it at the first card. ADR-0040's two-device convergence test still passes
  unchanged, and the rest of the offline suite with it.
- Gap 1 keeps its other half only: pdf.js `cmaps/` are still cached on first use rather than at
  save (ADR-0036).
