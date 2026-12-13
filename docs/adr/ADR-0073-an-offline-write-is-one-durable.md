# ADR-0073 — An offline write is one durable step, and a refused flush is said out loud

**Status** Accepted · 2026-12-12 · amends ADR-0037 and ADR-0040 on the client side, narrows
gap 1 in `docs/ARCHITECTURE.md`

**Context.** ADR-0037 and ADR-0040 decided what a queue entry *means*: an id the client mints,
a create replayed idempotently, a delete kept as a tombstone, a `409` reported as *removed
elsewhere*, a `4xx` reported as *the library refused it*. Reading the Android store against
those promises found six places where the implementation had not kept them.

1. A create or a delete wrote the visible row and the queue entry as two independent durable
   writes, in opposite orders. Android reclaims a backgrounded app without warning, so a kill
   between them lost the write for good: a delete with no tombstone came back on the next list
   read, and a create with no entry sat on screen while the panel said it was synced and the
   next list read destroyed it.
2. `reset()` — *Change server* — emptied the store while a flush was still awaiting the
   network. The answer then wrote the **old** library's position and annotations under book ids
   of the new one, permanently, since nothing was queued any more. A `save()` in flight was
   worse: the file was deleted under it and the row written afterwards.
3. `flush()` was gated on `isInternetReachable`, which on Android requires a **validated
   upstream**. A library on the same LAN (or behind a captive portal, or a VPN with no
   downstream) answers every read while that flag stays false, so writes queued forever with a
   *Sync now* button that returned in silence and a retry timer that never started.
4. The flush's own result was discarded. A create the library refused (`404` book deleted,
   `409` tombstone) deleted the queue entry **and** the local row — the only copy of the note —
   and left the panel reporting zero pending changes.
5. A note edited while its create was in flight was lost: the POST carried the snapshot taken
   before the edit, then the queue entry was deleted and the local row overwritten with the
   older server copy. `updateQueuedCreate` existed for exactly this case and was defeated by the
   flush deleting the row it had patched.
6. A list read computed before a create landed deleted that row on arrival: `createIds` was
   already empty (the flush removed the entry) and the row's `created_at` was the day it was
   made, not the day it synced.

**Decision.**

- **One annotation change is one exclusive transaction, queue entry first.** `store.ts` gains
  `commitAnnotationCreate`, `commitAnnotationEdit`, `commitAnnotationDelete` and the settled
  pairs `commitAnnotationSent`, `commitAnnotationGone`, `commitAnnotationRemoved`, all over
  `withExclusiveTransactionAsync` on its own connection (`withTransactionAsync` shares the
  connection, so a statement issued elsewhere can land between the two writes). The queue entry
  goes first in every direction: a process killed in between leaves an idempotent replay
  (ADR-0037) instead of a row no queue will ever send.
- **A pass carries the store's generation, and `reset` waits for the old one.** The provider
  keeps a counter `reset` moves *before* it awaits the in-flight flush and the writes tracked
  under the generation that just ended — a save, a position (stored by the reader or adopted
  from the library), a catalogue or annotation snapshot, a removal, an annotation change — and
  empties the store; every hook of that pass asks `isSameStoreGeneration` before it writes and
  drops its answer when the store moved. Each local write is tagged with the generation it
  started under (`TrackedWrite`), so the drain takes exactly the writes that could still land
  in the emptied store and not a write that begins after the bump, which belongs to the store
  being filled (`writesToDrain`, `drainBeforeReset`, `resetStore`). `save` checks the same
  counter after the download and re-checks the file after writing the row, but those checks are
  not what closes the race — the check only says the address had not changed when it ran, so a
  row it had already decided to write could still land after the store was emptied. Waiting for
  the whole write is what closes it.
- **The flush is attempted whenever there is a session and a store.** The platform's
  `isInternetReachable` is not evidence about the library, so `online` now means *the phone has
  a network* (`isConnected`), and the retry timer asks the queue rather than the platform. A
  request that really fails is a retryable `network_error`, and the queue keeps its entries.
- **A hook failure is this device's, never the library's verdict.** The flush classifies only
  the sender's own answer; a throwing hook leaves the entry queued instead of being read as a
  `4xx` and dropping the only copy of a note.
- **The queue entry is the owner's newest word.** Before settling a create the flush compares
  the entry that was sent with the entry queued now (`createPatchFromQueue`, note and colour —
  the only fields a patch can change, ADR-0037). A difference is sent as the `PATCH` it is; an
  equal entry is settled, and `commitAnnotationSent` clears the entry only when the copy queued
  now is still the copy that was sent (`newerQueuedCreate`).
- **An entry the library already holds replays as a patch, never as a second create.** The
  moment a create answers, the row is live on the library, so a newer copy that is still queued
  is marked `live` (`queue_create.live`, schema 2) *before* the derived `PATCH` is attempted.
  That order is the whole point: a `PATCH` that fails, or an edit that lands inside it, leaves
  an entry that the next pass sends as a patch. Replaying it as a create would not converge —
  `server/reader/repository.ts` updates on conflict only when the stored row is a tombstone, so
  a `POST` of a live id answers with the stored, older copy; the next pass would then see no
  difference, delete the entry and write those older words over the local row.
- **A refusal is kept, reported and never silent.** `onCreateDropped` removes the queue entry
  and **keeps** the row, marked unsent (`annotation.pending`), which `replaceAnnotations` now
  spares from a list read — the library does not have it and never will, so the list is not
  where it would come back. `flush()` returns the pass (`FlushAllResult`, with `stored`,
  `dropped`, `refused`, `superseded` and the depth still queued *after* the pass — the queues
  are counted once the annotations have drained, so a successful sync reports zero) and
  Settings' *Sync now* says how many the library refused, how many another device removed and
  how many are still waiting. A refusal is reported by what happens to it
  (`refusalsOf`): a refused create keeps its row here, a refused removal spends the entry and
  the annotation returns on the next read, and a refused position is discarded — the panel says
  which, because "stayed on this phone" is false for the last two.
- **A row a flush stored after a list read left is kept.** The result carries the creates it
  stored; the provider remembers them per book and the next list read protects them
  (`SyncedIds`), so a highlight that landed on the server while the read was in flight does not
  disappear from the phone.

**Rejected.**

- **A fourth table of queued patches.** A patch needs a row to patch, and the row it patches is
  the create still queued: the entry already is the patch, since `updateQueuedCreate` rewrites
  it. A second queue would be a second ordering to keep in step (ADR-0040's argument against a
  second tombstone table).
- **Marking a refused row with a new column.** The table already has `pending`, which means
  exactly *the library has not accepted this*; a refused row is that, permanently. A `refused`
  column and a card variant are a UI decision, and this one keeps the text without inventing a
  state the panel has no words for yet.
- **Deleting a refused row after a grace period.** The same argument ADR-0040 used against
  purging tombstones: no horizon is honest, and the cost is one row of ~100 bytes.
- **Waiting for a reachable-baseUrl probe before flushing.** A probe is a second request whose
  failure mode is the flush's own; a flush that fails is already cheap and retried.
- **Blocking `reset` on every write.** Only the annotation pairs need the exclusive transaction;
  a position is one row whose loss costs a page, not a note.

**Consequences.**

- A kill between two writes is now a replay, not a loss. The price is one extra connection open
  per annotation change — three to five statements on a table with tens of rows per book.
- The reader's *Not synced* badge now follows the row (`listUnsentAnnotationIds`), not only the
  queue, so a refused create keeps its badge and its text. `pendingCount` still counts the
  queue: a refused row is not waiting, and it is reported by the pass that refused it.
- Changing server while a flush or any local write is in flight waits for it (up to the request
  or download timeout) in exchange for never writing one library's position under another's
  book id. Waiting for the flush alone was not enough: a save that had already decided to write
  its row still landed in the emptied store and drew the old library's shelf again, so every
  local writer now goes through `tracked()` — `save`, `remove`, `saveProgress`,
  `reconcileProgress`, `rememberCatalogue`, `rememberAnnotations` and the three annotation
  changes — and a fire-and-forget shelf read can no longer land its catalogue row after
  `clearStore`. `resetStore` moves the epoch, drains the tagged writes and the flush, then
  empties the store, in that order (`resetStore`/`drainBeforeReset` are pinned in the suite). A
  write that starts once the epoch has moved carries the new generation and is not waited on: it
  belongs to the store being filled, so its row is legitimate (the practically unreachable
  window is a new save between the bump and `forgetServer()`, which the Change-server modal
  blocks). A save whose download finishes after the switch still deletes its own copy and writes
  nothing.
- `queue_create` gains a `live` column. `CREATE TABLE IF NOT EXISTS` cannot add one, so
  `schema.ts` adds it where the table's own column list does not find it (`pragma_table_info`)
  — idempotent on every open, on a fresh database and on a migrated one.
- `mobile/test/offline.test.ts` pins what a plain Node test can reach: the revision guard
  (`createPatchFromQueue`, `newerQueuedCreate`), the live replay (`queuedCreatePatch`), the live
  marking before the derived patch (against the fake store: an edit that lands inside the create
  survives it marked live and replays as a `PATCH`), the flush result shape
  (`stored`/`dropped`/`refused`/`superseded` and `refusalsOf`), a throwing hook not being
  classified as a library verdict, the reset epoch (`isSameStoreGeneration`) and its drain
  (`writesToDrain`, `drainBeforeReset`, `resetStore`: a write from before the bump is awaited,
  one that starts after it is not, and the store is emptied only once they have landed), the
  per-book `SyncedIds`, and `flushAllQueues` itself against a fake store — `sync.ts` takes the
  store as a parameter for exactly that, which is what caught the depth being counted before
  the annotations drained. The wiring left outside: React Native's own store, network flag and
  app-state events, and the SQL of `store.ts` (it imports `expo-sqlite` at module scope, so a
  Node test cannot load it); those are hand-checked on a device, and this ADR records the rules,
  not a claim that a test runs them.
