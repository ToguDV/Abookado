# ADR-0040 — Two offline readers converge by id, and a delete leaves a tombstone

**Status** Accepted · 2026-12-08 · the offline queue and the device store retired by ADR-0095 ·
closes the backlog's *Two devices offline on the same book*, narrows gap 1 · supersedes ADR-0037's
rejected *Tombstones and a merge policy for two devices — still open (backlog item 4)*: the item
is decided here · *The annotation list is still not snapshotted* narrowed by ADR-0043

**Context.** ADR-0023 ordered positions by the client's capture time and ADR-0037 gave an
annotation an id the creating device mints, so a write can queue and a flush can replay. Both are
single-reader fixes: there is one writer, the guard only orders that writer's own replays, and a
delete removes the row. Two devices on the same saved book break that in three places.

1. **A position.** Both devices queue a position, both capture times are plausible — each is the
   device's own clock — and the guard picks one. But the loser never learns it lost:
   `flushOfflineProgress` records the stored row only when the write was `applied`, so the device
   whose capture was refused keeps *its* position in `library-positions` and reopens there.
2. **A create whose answer was lost, later deleted.** The queue entry survives the write it did
   not see succeed (ADR-0037), the other device deletes the annotation, and the replay inserts it
   again: `insert … on conflict(id) do nothing` has nothing to conflict with once the row is gone.
3. **A delete with no network.** The `DELETE` fails with a network error, the reader is told
   "could not be removed", and the one act that costs nothing locally is the one that is lost.

A position is a scalar with one row: last capture wins, and the fix is the loser accepting the
winner. An annotation set is a set: losing one silently is worse than asking, so an id converges on
its own and a delete has to leave a record instead of erasing the only one.

**Decision.**

- **Positions keep the ADR-0023 rule, unchanged.** One row per book, forward-only on
  `captured_at`, a refused write answers `200` with the stored row and `applied: false`. There is
  no vector clock and no merge: convergence is one line of client repair — a refused flush records
  the **stored** position in the device snapshot, so the device that lost adopts the winner instead
  of keeping a position the library does not hold. Two captures that are equal still refuse the
  second, so the stored row stands.
- **An annotation converges per id, on the same capture time, and a delete is a tombstone.**
  Migration 7 adds `annot.deleted_at` (nullable). A live annotation is `deleted_at is null`; a
  delete keeps the row and stamps the column with the client's capture of the delete. The list and
  every other read filter tombstones out, and a partial index (`annot_live`, same columns as
  `annot_book`, `where deleted_at is null`) keeps the list query the same shape it was.
- **A delete always beats the row it tombstoned; only a strictly newer create revives the id.**
  The two writes are not symmetric, and the asymmetry is the rule. `DELETE` on a live row
  tombstones it unconditionally: it never compares `deletedAt` against `created_at`, because the
  repository floors the stamp at `created_at + 1` (next bullet), so a tombstone always postdates
  the row it hides — a delete captured 30 s before the create still wins, and that is deliberate:
  the device that says "remove this" is the device holding the row. From then on the id stays
  deleted, and the only write that undoes it is a create whose `createdAt` is **strictly newer**
  than `deleted_at`; that revival answers `201`, like a create, because the row was written and
  not re-sent. A create captured at or before the tombstone answers `409 deleted`, and a create
  with no capture time cannot revive one at all: it was stamped with the server's clock, so it has
  nothing to prove it is newer, and the only client that replays an id is the queue, which always
  carries the capture. `POST` inserts a new row or replays a live one as a `200` with the stored
  row (ADR-0037, unchanged); `DELETE` on a tombstone answers `204` and moves `deleted_at` forward
  only, so a replay cannot weaken a veto. `PATCH` and `getAnnotation` see live rows only: a stale
  note patch can neither edit nor revive a deleted annotation.
- **The delete's capture travels as a query parameter.** `DELETE /api/books/:id/annotations/:id?deletedAt=<ms>`,
  clamped by the same 24 h skew as a position and a create. It is a parameter of the request, not a
  document, so it does not get a body on a method that has no use for one.
- **A delete stamps `max(Date.now(), createdAt + 1)`, and the repository enforces the floor.** A
  device whose clock stepped back between making a highlight and deleting it must still have its
  delete beat the create it is undoing; this is the strictly-increasing rule ADR-0023 already uses,
  applied to the pair the delete resolves. The client stamps it, but the ordering is not the
  client's to keep: a row may be dated ahead of the server clock (a create up to the 24 h skew), and
  `?deletedAt=` lets any capture in, so `deleteAnnotation` floors the stamp at the stored
  `created_at + 1`. Without that floor a delete captured "now" on a future-dated row stores
  `deleted_at < created_at`, and the create gate revives the annotation on the next replay — the very
  failure this ADR exists to close.
- **Deletes queue on the device.** `library-pending-annotation-deletes` holds `{ bookId, id,
  deletedAt }`, flushed after the creates — a create then a delete of one id therefore ends absent
  in either order — and retried on `online` and the 30 s timer beside the create queue. The reader
  hides the row at once and the list subtracts queued deletes from what the server answered, so a
  reopen before the flush does not bring the row back. When the device has no room to keep the
  removal, the row stays on screen and the toast says the removal will not happen: hiding it there
  would show as done what was just admitted to be impossible.
- **A queued delete has no card, so nothing claims it synced.** The row is gone from the panel;
  the toast says "Removed on this device", which is all this device knows. *Not synced* stays what
  it was: a create that exists on screen and not in the library.
- **`409 deleted` is news, not a refusal.** The flush drops that entry, reports it as
  `superseded` and says the annotation was removed on another device; the online create path does
  the same. The provider keeps those ids so that a reader which is open drops the row it painted —
  the library does not have it, and a badge clearing without the row going would be the same lie
  in a different place. A `4xx` a retry would fail the same way keeps its old meaning: the library
  refused it, said out loud.
- **The annotation list is still not snapshotted.** Convergence is defined at the moment the
  network returns, and both devices then read the server's list, which is the only place the two
  sets can agree — so it does not need the snapshot, and gap 1 stays open for offline *reading*.
  A snapshot would also need tombstones on the wire and a merge on every read, and it would let an
  offline open show rows another device has already deleted, which is the lie ADR-0031 refused for
  `/api/*`.

**Rejected.**

- **Vector clocks, a CRDT set, per-field last-writer-wins.** An id is minted by one device and
  never written by two at once; the only cross-device question left is whether that id exists, and
  two timestamps answer it. A version vector would put a blob in every row of a SQLite table on a
  2 GB VPS to decide nothing this does not.
- **A second table of tombstones, beside `annot`.** A join or a second query on every list and
  every create, a foreign key to keep straight, and a delete that has to move a payload between
  tables. One nullable column and one partial index keep the id, the book scope and the cascade
  exactly where ADR-0037 put them.
- **Hard delete, plus "never replay a create that might have landed".** The queue cannot know: the
  answer that said so is exactly what was lost. ADR-0037 chose to replay and take the stored row,
  and without a tombstone a replay after a delete is indistinguishable from a fresh create.
- **A tombstone that is a permanent veto.** It is the same ordering rule with an exception carved
  into it. Only the creating device holds that id, so a create with a newer capture is not a race,
  it is the same owner saying yes again; a *replayed* create is older by construction and loses.
  The permanent veto would make "delete the wrong highlight, then undo" cost a lost id.
- **Purging tombstones after a window.** No horizon is honest without a number: the device a sweep
  would resurrect from is exactly the one that was offline longer than the window. The cost is a
  row of ~100 bytes per deleted annotation, and a sweep is a later decision with a measurement
  behind it, not a guess in the first one.
- **A `deleted`/`deletedAt` field on `ReaderAnnotation`, so the client sees tombstones.** Then a
  tombstone is an annotation in the type every consumer reads — the panel, the paint slot, the
  drawer — and each of them would need a branch to ignore it. The client learns a deletion the way
  it learns everything else about the library: by reading the list.
- **A `/sync` endpoint that takes a set and returns a set.** The per-object routes already carry
  the ordering they need (`captured_at`, `createdAt`, `deletedAt`), and a bulk route would be a
  second protocol to keep in step with the first on a single-owner library.
- **Not queueing deletes, and treating a failed `DELETE` as the reader's problem.** It is the one
  write with no local cost, and the failure mode is the worst one: the annotation the owner
  removed is still there, on every device, and nothing says so.

**Consequences.**

- A deleted annotation cannot be resurrected by a replay, and the queue that held the create learns
  why (`409`) instead of quietly winning. The residual risk is the clock: both stamps pass the same
  24 h clamp, so a device a day ahead can still beat a delete made today — the same exposure
  ADR-0023 accepted for positions, narrowed rather than hidden.
- The price on the VPS is one nullable column, one partial index, one extra row read per create and
  per delete, and no background job, no new dependency, no new process. Tombstones live in `annot`,
  a table with tens of rows per book; the whole table is a rounding error next to one saved PDF.
- `DELETE` is idempotent now: a second call answers `204` where it answered `404`. An older shell
  treated `404` as "already gone" and hides the row, so it keeps working; the client treats `404`
  the same way for the case that still produces it (an id that never landed).
- Nothing in `src/` changed, and nothing in `app/` learned a new word except the delete queue and
  the `409`: tombstones do not cross the wire.
- Gap 1 stays open for reading, and it says so: an offline open still lists only the creates this
  device is waiting to send.
- **Measured, and by which test.** The server-side guard is
  `server/reader.merge.test.ts`: it replays two devices' queues out of order against one book and
  asserts a single final annotation set and a single position — a create on A, a delete on B and
  A's replayed create (no resurrection, `409`), a delete followed by a re-create with a newer
  stamp (one row, revived), a flush replayed twice (still one row, still `204`), and a refused
  late position answered with the stored row; `server/db.test.ts` migrates a version-6 library and
  proves its rows come out live and the partial index is there. The position half of that file is a
  **guard, not a regression test**: the ordering rule it exercises already held on `main`, so it
  passes with the client repair reverted. The client half is measured against two real browsers:
  `e2e/app.spec.ts`'s *two offline devices converge on one position and one set* puts two contexts
  offline on one saved book, gives each a highlight and a position, reconnects both, and asserts
  the device whose capture lost adopts the stored position and that both drawers list the same two
  ids — remove the adoption from `flushOfflineProgress` and it fails. Still **hand-checked**: the
  *online* refusal path in `flushProgress` (same one-line rule, no browser case), the offline
  delete queue, and a `409` taking a painted card back.
