# ADR-0078 — A note body is ordered by its capture, like every other reader write

**Status** Accepted · 2026-12-13 · amends ADR-0023 and ADR-0040 · closes the update half of *Two
offline readers converge by id, and a delete leaves a tombstone*

**Context.** ADR-0040 defines convergence for "an annotation … on the same capture time": a create
carries `createdAt`, a delete carries `deletedAt`, and both are ordered against the tombstone. The
one write the owner makes with their own prose had no capture at all. `PATCH /api/books/:id/annotations/:id`
took `{ note }`, ran `update annot set note = ?, updated_at = ?` with no comparison, and stamped
`updated_at` with the server's arrival clock.

Both clients edit from a row they fetched when the book was opened. The desktop reads the
annotations once, the phone holds the same rows in SQLite, and the editor is pre-filled from that
copy. So the sequence is ordinary: the phone opens at 09:00; the desktop edits the note at 10:00;
at 10:05 the phone saves an edit written against the 09:00 text. The patch has nothing to be
compared against, so it wins — the desktop's text is gone from the only copy (there is no history
table), and the row now looks newer than the note it holds. Neither device is told, and the phone's
next open shows the older wording as if it were the latest. This is the silent overwrite ADR-0040
closed for creates (the revival gate) and deletes (the tombstone stamp), left open for the field
that carries the owner's own words.

**Decision.**

- **A patch carries the client's capture, in the same field name a position uses.** `PATCH` accepts
  an optional `updatedAt` (ms), the moment the edit was saved. Omitted means an older shell, and
  last-write-wins, exactly as it does for a `PUT` progress.
- **A patch also carries the row version it was written against.** `baseUpdatedAt` is the
  `updatedAt` the editor was opened with — the field the client already holds, not a new one on the
  wire. The capture dates the *save*, so a dialog opened at 09:00 and saved at 10:05 sends a 10:05
  capture and would outrank a 10:00 edit it never saw; a base older than the stored row is that
  draft, and it is refused. The base is compared against `updated_at`, which is the server's own
  clock on both sides of the comparison, so no client clock and no skew enters it.
- **Migration 16 adds `annot.captured_at`,** the capture of the content the row holds. It is not
  `created_at` (when the row was made) and not `updated_at` (the server's clock when it changed):
  it is the one value a second device's patch can be compared against. `NULL` means the writer
  carried no capture — a legacy row, or an older shell's write.
- **The guard is strictly newer, and a refusal writes nothing.** The update runs
  `where ? is null or captured_at is null or ? > captured_at`; a patch captured at or before the
  stored capture matches no row, and the route answers `200` with the stored row and
  `applied: false`. It is the same shape as a position's refusal (ADR-0023), for the same reason: a
  refused write is news, not an error, and the losing client adopts what the library keeps instead
  of retrying. The base check is a second conjunct of the same statement — a patch either lands
  whole or changes no column, `updated_at` included, so the stored row is byte-identical after a
  refusal.
- **A create dates the content it wrote.** `POST` stores its `createdAt` capture in
  `captured_at` too, so a note sent in the create body cannot be overwritten by an edit captured
  before the row was made. A create that carries no capture leaves it `NULL`: it was stamped with
  the server's clock, and comparing a client capture against a server stamp is the mistake
  ADR-0023 exists to prevent.
- **An uncaptured patch keeps the stamp it finds.** Its content has no age of its own, and writing
  `NULL` would drop the stamp the row already carries: the row would then claim no age at all and
  accept *any* queued capture, including one it had already beaten. Keeping the old stamp is the
  conservative reading — the content is at most as new as the row it replaced — and the column
  never goes from known to unknown. This differs from a position on purpose: a `PUT` with no
  capture clears `progress.captured_at` (ADR-0023) because a position is one value whose whole rule
  is last-write-wins; an annotation's stamp is an ordering every queued edit is compared against.
- **The note and the colour share one capture.** A patch is one content edit; ordering its fields
  separately is the per-field last-writer-wins ADR-0040 rejected, and it would let a stale note
  ride a fresh colour.
- **A capture alone is not a patch.** The body schema requires `note` or `color`: otherwise
  `{ updatedAt }` would move the row's ordering forward without changing a word and mask the next
  real edit.
- **The clients send the base they read and the capture they save with, and adopt the answer.** The
  web reader and the phone stamp `Date.now()` when *Update note* is pressed (not when the text was
  first shown) and send the `updatedAt` their editor was opened with as `baseUpdatedAt`. When
  `applied` is false they replace their row with the one the answer carries and leave the editor
  open with the owner's text in it, rebased on the row that stands: nothing typed is lost, and the
  next Save is a genuine later edit. The notice lives *inside* the editor — a toast paints under
  the overlay it is open in — and says the note was saved on another device first, so the kept
  version stands unless the owner saves again. The phone's offline path is unchanged for a note
  whose create is still queued — that patch is applied locally and never reaches the server — and
  it sends the base of a row it holds from the library, whose `updatedAt` is the server's.

**Rejected.**

- **An `If-Match`/`ETag` precondition and a `409`.** A base check belongs in this PATCH, but not as
  an HTTP precondition answered with an error: `409` reads as "this request was wrong" to every
  client and to `reportAnnotationError`, when the owner's edit was well-formed and simply written
  against an older row, and a version header carries no capture to order a patch that has no base.
  The base travels in the body, the answer is `200` with the stored row and `applied: false`, and a
  client that cannot send it (an older shell) keeps last-write-wins.
- **Ordering only the note, with its own column.** Two clocks on one row for two fields the editor
  writes together, and a conflict the repository would have to resolve field by field.
- **Comparing against `created_at` instead of a new column.** A create and an edit are different
  events on the same row; `created_at` is immutable by design (ADR-0047's cursor is built on it),
  so it cannot also record when the body last changed.
- **A server-side merge or a history table.** There is one owner and one prose field; the newest
  capture is the whole policy, and a history is a feature, not a fix.

**Consequences.**

- An edit captured later wins wherever the two requests land, and the device that lost learns it
  from the answer instead of from a later reopen. What the two guards together cover is one row:
  an edit, or a draft written against an older row, is refused rather than merged, and the owner
  is told. What they do not cover is a merge of fields — the note and the colour are one base and
  one capture, so a colour change written against a row whose note already moved is refused whole,
  not applied per field. Two writers that read the same base and both save: the first lands, the
  second is refused and rebased, so the second's text is kept in its editor but not merged. A
  client that sends no base (an older shell, and any client before this ADR) keeps last-write-wins,
  and so does a row written before migration 16, until a captured patch gives it an age.
- Two device clocks that disagree resolve the way two positions already do: the later capture
  wins, so a device whose clock runs *behind* another's loses its edits on a row the other one
  wrote until its own clock passes that capture, and a create from a clock that is ahead dates the
  note it carried. The skew is the owner's own two devices, clamped to a day on the way in, and it
  is not a server merge to fix here.
- Rows written before migration 16 have no capture: their next captured patch applies, and an
  uncaptured patch leaves the column as it is (NULL for those rows). Nothing is rewritten.
- One nullable column, one branch in the update, and one optional wire field. `AnnotationResponse`
  is unchanged; `PATCH` answers the new `UpdateAnnotationResponse`, and a client talking to a
  server from before this ADR reads `applied ?? true` and behaves as it did.
- `server/reader.merge.test.ts` pins the cases: a patch captured before the stored one is refused
  with the stored row, a draft based on an older row version is refused even with a newer capture
  and the row is byte-identical afterwards, a stale base with nothing to change is still a no-op,
  the adopted row is a base that lands, a patch with no base (or no capture) keeps last-write-wins
  and keeps the stored stamp, a tie does not move the row, and a patch on a tombstone still answers
  `404` whatever its capture or base.
