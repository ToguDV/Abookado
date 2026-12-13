# ADR-0082 — The create clamp is spent at the first insert, and a bound cannot revive a tombstone

**Status** Accepted · 2026-12-14 · amends ADR-0040 · narrows ADR-0078's create half

**Context.** ADR-0040 orders a create against a tombstone with
`excluded.created_at > annot.deleted_at`, and floors the tombstone at the stored `created_at + 1`
so it always postdates the row it hides. Both stamps are client captures passed through
`captureTime(value, now) = min(value, now + 24 h)` — and `createAnnotation` recomputed that clamp on
**every** request, including a replay of a create that had already landed.

That is what the floor cannot survive. A phone two days fast makes a highlight offline; the queue
keeps its raw capture (`createRequestFromAnnotation` sends `createdAt` verbatim, because the entry
has to survive an answer that was lost). The create lands at `created_at = S1 + 24 h`, the answer is
lost, the owner sees the highlight on the desktop and deletes it, and `deleteAnnotation` floors the
tombstone at `S1 + 24 h + 1`. Half an hour later the queue replays the same entry: the same raw
capture, re-clamped against a later `now`, gives `excluded.created_at = S3 + 24 h`, which is greater
than the tombstone for any `S3 > S1`. The gate fires, `deleted_at` is cleared, the route answers
`201`, and the annotation the owner deleted is back on both devices. Every retry re-arms it: the
veto is not bounded by the day ADR-0040 assumed, it is defeated by any delay at all.

Two corrections to how the report first described it. The row was not re-stamped on each retry —
the update only runs against a tombstone, so a replay of a live row already kept its first
`created_at`; what drifted was the value the gate *compared*. And the residual ADR-0040 recorded
("a device a day ahead can still beat a delete made today") is not this shape: that accepts a fast
clock outranking a delete made while it is ahead. Here the same queued write outscores a delete that
was already floored above it, unbounded in time, which is the failure the floor exists to close.

**Decision.**

- **A capture the clamp touched cannot prove anything.** The gate counts a create only when its raw
  capture is inside the skew (`createdAt <= now + CAPTURE_SKEW_MS`). A clamped stamp reads "at least
  now + 24 h", and the `now` in that bound rises with the server clock, so two of them cannot be
  ordered and the later request always looks newer. The conjunct sits beside the existing "a create
  with no capture cannot revive": both say the same thing in the same place — a stamp the server
  cannot trust does not date a revival.
- **The clamp is spent at the first insert.** A create past the skew is still stored at the ceiling,
  and a replay still writes nothing, so the row keeps the stamp it was given. Nothing is re-derived
  on a conflict; after this, the only create that moves a stamp carries a capture the clamp trusts.
- **The revival rule is unchanged for a clock the clamp trusts.** A create captured strictly after
  the tombstone and inside the skew answers `201` and dates the row with its own capture. Only the
  unprovable case lost: a device more than a day ahead cannot revive an annotation it deletes. Its
  replay is refused with `409 deleted`, which the phone classifies as `superseded` and drops — the
  entry and the row go, so the write is not deferred until the clock agrees, it is gone. `ADR-0040`
  already made the same trade for an uncaptured create; this fix stops a *replay* from turning that
  refusal into a revival.
- **No migration and no wire change.** `created_at` is still the clamped create stamp, `409 deleted`
  still means "the library does not have it", and the gate gained one conjunct.

**Rejected.**

- **Refusing a create captured past the ceiling with `400`.** That is the offline highlight the
  queue exists to keep, and the write itself is fine dated at the ceiling — ADR-0023 accepted that
  for a position. What such a create cannot do is order itself, and the guard says exactly that.
- **Storing the raw capture beside the clamped one and comparing that.** A raw stamp from a clock a
  year ahead still outranks a tombstone floored an hour ago: the same defect with an extra column,
  and the column would be a client clock the server has no reason to trust (ADR-0023).
- **Comparing against the row's stored `created_at` on every conflict.** No create could ever
  revive: the tombstone is floored above that stamp by construction, so the undo ADR-0040 kept
  would be gone for every clock, not only the untrusted one.
- **A permanent tombstone.** ADR-0040 rejected it, and "delete the wrong highlight, then undo" still
  has to work for the clock the server can trust.
- **A shorter skew.** It changes how wide the window is, not the fact that a replay re-clamped
  inside it beats a delete made before it. The defect is the re-derivation, not the number.

**Consequences.**

- A replay from a clock beyond the skew answers `409 deleted` and the id stays deleted on both
  devices; the queue drops the entry as superseded, which is the outcome ADR-0040 already defined.
- One integer conjunct per create and no new column. Measured by `server/reader.merge.test.ts`: a
  create two days ahead is stored at the ceiling (asserted inside a `[before, after] + skew` window,
  as the delete clamp's test is), the replay answers `200` with the same `createdAt` and leaves the
  two stamps unchanged, the tombstone is `created_at + 1`, the replay after it answers `409` with
  nothing listed on either device, and a create captured after a delete from a trusted clock still
  revives with `201`. Without the conjunct that test fails at the replay with `201 !== 409`.
- What it does not fix, and says so: a device more than 24 h ahead is still dated at the ceiling, so
  a highlight it makes leads the book for a day. Its `PATCH`es are re-clamped the same way, but that
  guard compares against stored content, so a replay re-applies the same text, loses nothing and
  touches no tombstone. The owner's own two clocks stay the residual risk ADR-0040 recorded; the
  difference is that a queued create can no longer undo a delete.
