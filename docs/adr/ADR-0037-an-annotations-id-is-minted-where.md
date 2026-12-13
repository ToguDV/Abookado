# ADR-0037 — An annotation's id is minted where the annotation is created

**Status** Accepted · 2026-12-06 · closes the backlog's *Annotations created offline*, narrows
gap 1, amends ADR-0031 and ADR-0034 · the snapshot half of gap 1 closed by ADR-0043

**Context.** ADR-0012 and ADR-0031 made offline explicit and per book: a book is on the device
because the owner saved it, and a write made with no network queues. Positions got away with it
because a position is one row per book — a flush is a `PUT` that replaces it, and the capture-time
guard orders the replays (ADR-0023). An annotation could not queue at all: `annot.id` was
`integer primary key autoincrement`, so a highlight made on a train had no identity until the
server answered, and the queue has nothing to dedupe on when it flushes. The result was the one
thing a reader notices: positions survived the trip home and highlights vanished.

The id is the whole problem. Everything else the queue needs already exists — `localStorage`, the
`online` flush, the toast.

**Decision.**

- **The client mints a v4 UUID and it is the primary key.** `annot.id` becomes `text primary key`
  and holds exactly what the creating device sent. The reader has an identity at the moment it
  paints the highlight, which is the moment the network is least likely to be there.
- **`POST` is an idempotent insert, not a create.** `insert … on conflict(id) do nothing`, then
  read the row back scoped by `(book_id, id)`. A replayed flush answers `200` with the stored row
  where a first write answers `201`, and it never updates: a retry that arrives after an edit must
  not undo the edit. An id belongs to one book — the same UUID posted to another book is a `404`,
  not a move.
- **`createdAt` rides along, clamped.** The client's creation time is stored in `created_at` after
  the same 24 h clamp the progress guard uses, so a highlight made offline is dated the day it was
  made and sorts by it. `updated_at` stays the server's clock. An older shell that sends no
  `createdAt` gets "now", which is what it meant.
- **An older shell still works.** `id` is optional in the request body; without one the server
  mints a UUID. A cached app shell keeps creating annotations, it just cannot queue them — which
  was also true before this ADR.
- **The client shows the row before the request.** `saveAnnotation` mints the id, prepends the row,
  paints it, and posts. A failure the server may still take (status `0`, or `5xx`) queues the
  annotation and the drawer marks the card **Not synced**; a `4xx` a retry would fail the same way
  removes it and says so; a `401` signs out. The flush runs on `online` and after sign-in, next to
  the position queue.
- **A queued create can be deleted but not edited.** Deleting it drops the queue entry, and sends
  the `DELETE` anyway because the create may have landed with only its answer lost — a `404` is
  the ordinary answer for one that never did. Editing waits for the sync, because a note patch
  needs a row to patch; the card offers no Edit until then.
- **The paint slot stops comparing ids.** `newestAtCfi` used `id > id` to pick which annotation
  paints a shared CFI. A UUID orders nothing, so the list order decides: it is newest-first
  everywhere it is built (the server orders it, a create is prepended), the survivor is the first
  match, and `create-overlay` replays the list backwards so the newest lands last.
- **The migration rebuilds the table.** Version 6 creates `annot_next`, copies every row with a
  generated v4 UUID, drops the old table and renames. The table is small, nothing references it,
  and the cascade from `book` comes from the `references book(id) on delete cascade` in the
  rebuilt table. A row whose book is already gone is skipped: one orphan would abort the
  migration, and the boot with it. `MIGRATIONS` is exported so `server/db.test.ts` can build a
  version-5 library and migrate it for real.

**Rejected.**

- **A `client_id` column beside the integer id.** Two identities for one object: the drawer would
  key by one and `PATCH`/`DELETE` by the other, and every offline row would need a placeholder id
  replaced on sync — a remount of the very row it is trying to keep. The id is the thing that
  should be minted early; adding a second one does not change that.
- **A placeholder in the integer id space** (`-Date.now()`, a reserved range). A second namespace
  to reason about, collisions between tabs, and the remap on sync anyway.
- **Server-minted ids, as today.** The queue cannot dedupe an id it does not know, so a lost
  response means either a duplicate highlight or a lost one. That is the bug, not the design.
- **An upsert that updates on replay.** It makes a stale replay able to overwrite a note written
  after the flush. `do nothing` is enough for idempotency and cannot lose an edit.
- **Tombstones and a merge policy for two devices.** Still open (backlog item 4, gap 1): a set
  converging between two offline readers is a different problem from one client replaying its own
  create, and it deserves its own ADR.

**Consequences.**

- A highlight is durable when the reader makes it, not when the network agrees. The price is a
  queue that can outlive a restart and a card that says it is not in the library yet — the drawer
  never claims a sync that has not happened.
- The list order now honours the client's clock within the 24 h skew. A device whose clock is a
  day fast dates its own annotations at the clamp; they sort at the top, and nothing is lost.
- `annot.id` is a UUID in every URL, log line and test. The route validates its shape, and that
  validation runs before the session guard, so a malformed id answers `400` and the "every reader
  route requires a session" test uses a well-formed one.
- An offline open still lists only the creates this device made: the annotation list is not
  snapshotted in `localStorage`. Recorded in gap 1, not hidden.
- The queue is retried on a 30 s interval while the app is online — a `5xx` leaves no event to
  wait for — and another tab's flush refreshes the badge through the `storage` event, so *Not
  synced* is never a state that needs a reload to clear.
- A queue entry can be lost to a full `localStorage` or refused for good by the library. Both are
  now said out loud: the reader does not toast "saved on this device" for something it could not
  keep, and a flush reports what it dropped instead of letting the badge vanish as if it synced.
- The regression is a test, not a claim: `e2e/app.spec.ts` highlights a passage with the network
  off, asserts the card says **Not synced**, reconnects, asserts exactly one row on the server
  under a UUID, and reopens the book to find the card synced. `server/reader.test.ts` proves a
  replay is a `200` with the same row, that an id cannot cross books, and that the capture time is
  clamped; `server/db.test.ts` migrates a version-5 library and checks the rows, the index and the
  cascade.
