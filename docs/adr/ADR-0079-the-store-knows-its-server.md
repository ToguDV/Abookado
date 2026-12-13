# ADR-0079 — The store knows its server, and change-server is not how a write is lost

**Status** Accepted · 2026-12-13 · amends ADR-0065's *Change server*, makes ADR-0039's saved-book
promise true, narrows gap 4 in `docs/ARCHITECTURE.md`

**Context.** ADR-0065 decided that **Change server** resets the Android store, "because the rows
belong to the server that minted them", and ADR-0073 made that reset safe against a write that was
still in flight. Four things were read against the code and all four held.

1. The reset was reached without ever asking what was still queued. `SettingsScreen` called
   `offline.reset()` and `forgetServer()` in a `finally`, so a highlight, a note or a position
   captured with the network down was deleted from the only place it existed — even when the
   library was reachable at that moment and the write could have been sent. The confirm text
   warned only about downloaded books.
2. Nothing in `library.db` said which server its rows belonged to. `saved_book`,
   `catalogue`, `position`, `queue_create` and the rest are keyed by the server's integer book id,
   and the database has one name for the whole app. Ownership was inferred at runtime from
   `baseUrl`, which is `null` when the stored address fails `validateBaseUrl`, and the reset's
   failure was swallowed (`catch {}` in Setup, `finally` in Settings). An address change with a
   locked or busy store then left the queues alive, and the provider's *session landing* flush
   posted the previous library's book ids at the new one: a stale capture overwrote a book's saved
   position, a create attached to whatever book now held that id or was refused.
3. The catalogue prune kept the newest `CATALOGUE_LIMIT` rows with no exemption for
   `saved_book`. ADR-0039 justified the bound *because* "a book saved for offline reading is
   written into it as it is saved" — the write happened, the prune did not honour it. Past 1000
   newer books the saved book's row went while its 200 MB stayed in
   `documentDirectory/books/`, and `ReaderRoute`'s offline fallback needs the row: the owner got a
   network-error sentence.
4. The copy was a union, merged by id, and pruned only by age. A book deleted on the desktop never
   left it, so a cold offline boot still offered the dead id, and every annotation queued for it
   was refused by the server. (The refused row itself is kept since ADR-0073; the *shelf* still
   offered the book, which is the other half of the problem.)

**Decision.**

- **The store records its origin.** `schema.ts` (schema 3) adds one `meta` row, `origin`, holding
  the address of the server whose book ids and queues the rows carry; `store.getStoreOrigin` /
  `putStoreOrigin` read and write it, and `clearStore` empties it with everything else. The address
  comes from the session's stored address, not from a screen's in-memory copy: `session.tsx`
  exposes `storedAddress` (the normalized address when it validates, the raw one when it does
  not), and the provider claims an unclaimed store with it. `offline.origin()` reads the row for
  the Change-server screens and claims it with **that same stored address** — the raw string when
  this build cannot validate it, because an unreadable address still names the server the rows
  came from — so a store that has not finished loading, or one from before this ADR, cannot pass
  for a fresh one. What an unclaimed store gets is a claim, not a guess: it is written under the
  address the phone holds at that moment, whatever that is, and a store whose address is null
  stays unclaimed and is claimed by the next address the phone stores. An address this build
  cannot validate claims the store too, but nothing is sent for it — the flush needs a validated
  base URL — and the Change-server gate still runs against the claimed address before the store is
  emptied.
- **Only a reconciliation that finished is remembered.** The provider's `reconciledRef` is set
  after `reconcileStore` answered anything but `failed`, never before the claim. A locked or busy
  store at boot therefore leaves the address unsettled, and the claim is retried — by the next
  flush (which calls the same claim when the origin is still unknown), not only by a remount. The
  price of the old order was a single transient store error silencing every pass, the 30 s timer
  included, for the life of the process.
- **The origin decides replay from reset.** `originVerdict(stored, address)` answers `claim`
  (nothing recorded: the stored address becomes the origin and the queue is theirs), `same`
  (replay) or `foreign` (another library: never replay — a flush is refused until the store is
  replaced). The provider's flush asks the same question, so a pass can only post to the server the
  rows were written for. A `foreign` verdict at boot is the backstop for an address changed outside
  the gate (a restored keystore, a store from before this ADR); the gate is the normal path.
- **Leaving a server flushes what belongs to it, or refuses.** `leaveServer` counts the queue; if
  anything is waiting it runs one flush and clears the store only when nothing is left. Otherwise
  it answers `refused` and the screens keep the address, the routes and the token. Settings says
  how many changes are waiting and *Sync now*, and Setup says which address they could not reach.
  A store error during the reset also blocks the change instead of being swallowed. The screens
  reset **before** storing the new address, so a crash in between leaves the old address with an
  empty store rather than a new address with the old rows.
- **The refusal has one way out, and the owner takes it by name.** A library that is gone — the box
  destroyed, the address lost — can never drain its queue, so a refusal with no exit would lock
  the phone to a server that does not exist: Setup would keep telling the owner to connect to an
  address that no longer answers. `leaveServer(steps, { discardPending: true })` skips the count
  and the flush and goes straight to the clear, and `reset({ discardPending })` passes it through
  only from a confirmation that names the number. Both screens that can change the address offer
  it when the pass could not drain, beside *Keep them*: Settings' Change-server confirmation, and
  Setup's refusal alert — the second one matters because a phone whose library is gone may not be
  able to reach Settings at all, and the count comes from the refusal (`reset` answers
  `{ outcome: 'refused', pending }`) rather than from a stale screen value. Nothing else in the
  app takes that path; the default is still flush, then refuse.
- **A saved book is never pruned.** The rule moved out of SQL into `cataloguePruneIds` (pure, so a
  plain Node test pins it): the prune keeps the newest `CATALOGUE_LIMIT` rows **and every row
  `saved_book` names**, and deletes the rest.
- **A prune deletes in bounded batches.** One `DELETE … WHERE book_id IN (?, …)` bound a parameter
  per doomed id, and SQLite's ceiling on bound variables is a build property: 999 before 3.32,
  which is Android 12 and below, inside the `minSdk` 24 floor. A 1000-row prune failed there, and
  because it ran inside the transaction that was also storing the fetched page, a library that
  emptied and was re-imported made the walk store nothing at all, silently, on those devices.
  `catalogueDeleteBatches` (pure, `PRUNE_DELETE_BATCH = 500`) splits the ids so no statement can
  outgrow the oldest ceiling still in the field; every id lands in exactly one batch and no batch
  is empty.
- **A complete walk is authoritative.** `rememberCatalogue(books, walkedIds)` takes the
  whole-library walk the shelf made when a first-page request with no search, no chip and the
  default sort reaches its last page. The provider passes those ids into the same prune, so a
  catalogue row the walk did not name belongs to a book the library no longer has and is deleted —
  still never a saved one. A search, a chip, a *Reading* shelf or a partial page passes nothing,
  and then only the limit applies.

**Rejected.**

- **Re-keying the queues to the new address.** A queued create carries a book id of the old
  library; there is no mapping to the new ids, and inventing one would put a highlight on whatever
  book happened to take the id. The queue is only meaningful to the server that minted it.
- **A `server` column on every table.** The store's rows are all one library's by construction
  (one database, one owner, one session), so one `meta` row answers the question the flush and the
  reset ask. A column per row would have to be written by every insert and could disagree with
  itself.
- **A refusal with no way out.** The first version of this ADR accepted the lock-out: an owner
  whose library was destroyed could not re-address the phone until a queue that can never drain was
  sent. That is not a price, it is a dead end — and in the unreadable-address case the advice
  ("connect to that library and sync") is impossible. The exit is the owner's own destructive
  confirmation naming the count, not a background retry, not a timeout: nothing may lose a write
  without a person choosing it.
- **Flushing in the background and resetting anyway.** A reset cannot wait for the owner to
  reconnect; leaving them with the old address and a sentence about the queue is the honest
  alternative, and one tap of *Sync now* later they can try again.
- **A server-side library generation for the walk.** It would make the copy learn about deletions
  without being walked to the end. It is also a wire field and a server migration for a bound of
  1000 rows on a personal shelf; the shelf already walks its pages, and the last page is a fact the
  phone has.
- **Classifying a create's `404` as its own verdict.** The row is already kept on a refusal
  (ADR-0073), which was the destructive half of this; the walk is what removes the dead book from
  the shelf. A distinct *this book is gone* label is a UI decision, not a second queue.
- **Deleting the dead book's positions and annotations with the catalogue row.** They are the
  owner's words and the only copy; ADR-0040's tombstone argument applies. They cost a row.

**Consequences.**

- A queued write survives an address change that cannot send it, and refuses the change instead.
  The owner who is offline re-addresses the phone once the library is reachable — or, when the
  library itself is gone, loses the queue on purpose: *Discard N changes and continue*, in the
  Change-server confirmation or in Setup's refusal, names the count, and only a person pressing
  it reaches `discardPending`. Nothing is discarded behind a retry, a sync or a timer.
- The store now has one more row and one more read on load. A store from before this ADR has no
  origin and is claimed by the first stored address, which is exactly what the devices in the field
  need on upgrade.
- A saved book whose catalogue row was pruned by an older build before this ADR is not repaired by
  it: the row is gone, and only a reachable library and a fresh save bring it back. The book is on
  the server, so that is one tap, not data loss.
- A restore of a *different* server database at the **same** address still looks like the same
  origin. Book ids can then mean other books; nothing in this ADR can see that, and the honest
  repair is still Change server (which resets) or a fresh import.
- `mobile/test/offline.test.ts` pins the rules a plain Node test can reach: the origin
  comparison, a reconciliation that failed leaving the store claimable (and the retry claiming it,
  with `same` writing nothing), a foreign store emptied before its claim, the leave-server gate
  (flush first, refuse when it cannot empty, never reset when nothing was queued) and its one
  destructive exit (`discardPending` clears without a flush), the prune's saved-book exemption, a
  complete walk deleting a dead row while an incomplete one deletes nothing. The prune's own
  statements are exercised through `prune.ts` — a module with no native import — against a fake
  transaction that refuses a statement past the variable ceiling, so the batching is pinned and not
  just the rule. The rest of `store.ts`'s SQL and the React wiring remain hand-checked on a device,
  as ADR-0073 records for its own rules.
