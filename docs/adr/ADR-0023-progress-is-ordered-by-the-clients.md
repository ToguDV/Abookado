# ADR-0023 — Progress is ordered by the client's capture time, in a second column

**Status** Accepted · 2026-11-29

**Context.** ADR-0022 wrote progress last-write-wins with a server timestamp. The client debounces
900 ms and also flushes on close, `pagehide` and `visibilitychange`, so two writes can overlap and
the older one can land last; the reopened reader then restores the older position. A first attempt
compared the client's clock against `progress.updated_at`, which is the *server's* clock: a browser
one millisecond behind was refused forever, and two captures in the same millisecond were refused
silently, with a `200` that looked like success.

**Decision.**

- **Two notions of time, two columns.** `progress.updated_at` stays the server's `Date.now()` —
  "when the row changed", asserted by the existing tests. `progress.captured_at` (migration 5,
  nullable) is the client's `Date.now()` when the position was captured, stamped once per position
  and reused across retries.
- **Forward-only guard on `captured_at`:** `on conflict … do update … where
  excluded.captured_at is null or progress.captured_at is null or
  excluded.captured_at > progress.captured_at`. A refused write is not an error: the route answers
  `200` with the stored row and `applied: false`, so the client drops the obsolete snapshot instead
  of retrying or re-sending it.
- **Strictly increasing on the client:** `max(Date.now(), last + 1)`, so two positions inside one
  millisecond still have an order.
- **Clamped, not trusted:** the server clamps to `[0, now + 1 day]` and the body schema caps the
  value at year 2100, so a broken clock cannot freeze its own column.
- **A hung write is abandoned:** every PUT carries `AbortSignal.timeout(10 s)`, and the abort
  lands in the same retry path as a network error.

**Legacy behaviour.** A row written before this ADR, and a client that sends no `updatedAt`, both
have `captured_at is null`. A null capture in the *incoming* write is accepted (plain
last-write-wins, as before); a null capture in the *stored* row lets the next stamped write take
over. An old client's write clears the column again, so the two behaviours never fight.

**Consequences.**

- A late write cannot overwrite a newer position, whichever order the requests land in.
- One nullable column and one branch in the upsert; no client-visible change beyond the optional
  `applied` flag.
- Offline conflict resolution is still unbuilt (ADR-0012); this only makes the single-reader case
  honest.
