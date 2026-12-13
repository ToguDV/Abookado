# ADR-0041 — A session slides on a budget, and a login failure is a row

**Status** Accepted · 2026-12-08 · narrows ADR-0017, closes the backlog's *Sessions that slide* item

**Context.** ADR-0017 chose a fixed seven-day TTL on purpose: one write per login instead of one
per request on a 1-core box, and one indexed read per protected request. Two consequences were
recorded with it and both hurt in use. A device that is opened every day still asks for the
password on the eighth day, because the row was written once and never moved. And the login
throttle was a `Map`: a restart — a deploy, a crash, a `tsx watch` save — emptied it, so ten
failures per address became zero.

The constraints did not change. The VPS still has one core and 2 GB, SQLite is still the only
store, and the goal recorded in ADR-0017 (no write on the hot path) is the reason a plain sliding
TTL was rejected then. So the renewal needs a budget, and the throttle needs to be durable in the
store that already exists.

**Decision.**

- **A session slides at most once per `SESSION_RENEW_HOURS` (default 24).** `session` gains a
  `renewed_at` column (migration 7, nullable). A lookup is still one indexed read; it selects
  `created_at` and `renewed_at` with the row, and only when
  `now - coalesce(renewed_at, created_at) >= sessionRenewMs` does it issue one `update` that sets
  `expires_at = now + sessionTtlMs` and `renewed_at = now`. A burst of requests on the same day,
  or a page turn every ten seconds, are reads only.
- **The renewed expiry reaches the browser.** `findSession` reports `renewed`, and `requireSession`
  re-sends the cookie with the new `max-age` through `reply.setCookie`, from the same
  `sessionCookieOptions(config)` login uses (`server/auth/cookie.ts`, one description of the
  cookie). The preHandler can set that header because `reply` is the reply going out; the cookie
  value is unchanged, so an in-flight request cannot be logged out by the renewal. `GET
  /api/auth/me` also reports the new `expiresAt`, though the cookie remains the source of truth.
- **Idle still expires.** Renewal happens only on a request. The check `expires_at <= now` runs
  before it, so a session nobody uses dies on schedule and its row is deleted, exactly as before.
- **The throttle is a table.** `login_failure(key, count, reset_at)` (migration 7, indexed on
  `reset_at`) replaces the `Map`. The class keeps its API — `retryAfter` / `fail` / `reset`, the
  injected `now()` — and takes the `Db` in its constructor. `fail` is one upsert: it starts a
  window, extends a live one, or restarts a stale one, so a failure is never a read followed by a
  write another caller could interleave with. `retryAfter` still answers seconds and the route
  still sends `429` with `Retry-After`.
- **The table is swept, not grown.** Every attempt calls `retryAfter` before it authenticates, so
  the sweep rides the read path: a window that closes while nobody is guessing goes on the next
  attempt, and a failure stays one statement. A sweep runs at most once per window, or once per
  1000 failures, and it deletes the rows whose `reset_at` has passed and then the ones closest to
  expiring until the table is back under the cap — dropping a failure only relaxes that address's
  limit, which is the safe direction. So the table holds at most the addresses that failed inside
  the window that is still open, at most twice that cap (2000 rows) between two sweeps however
  large the burst, and a row never outlives the next attempt. A restart is invisible: the same
  rows answer the same `429` with the same remaining seconds.
- **One clock, injected.** `buildApp` accepts `now?: () => number` and hands it to the guard, the
  throttle and `authenticate`. The suite drives eight days and a fifteen-minute window in
  milliseconds; production passes nothing and reads `Date.now`.

**Rejected.**

- **Renew on every request.** The simplest sliding TTL, and the one ADR-0017 rejected: it turns
  every read of a page into a write on a one-core box with a synchronous driver, and it makes the
  session table the busiest writer in the database.
- **Writing the renewal only when the row is close to expiry.** Cheaper still, but it makes the
  write time a function of the TTL, so a session silently stops renewing whenever someone lowers
  the budget, and the "used on day eight" case depends on which day the code looked. A fixed gap
  between renewals is a number you can read off the config.
- **A second cookie as a sliding marker, or signed stateless tokens.** Both move the session out
  of SQLite, which is what makes logout real and password rotation revoke everything (ADR-0017).
  Neither is worth it for one row.
- **Keeping the throttle in a JSON file.** A second failure domain next to SQLite, with its own
  write ordering, its own corruption mode and no index for the prune. The table costs one
  migration.
- **One row per failed attempt, for an audit trail.** It grows with the attack and every read
  becomes a `count(*)` over it. The limit is about the next attempt, not the history.
- **Letting a restart keep resetting the throttle.** The recorded failure was the safe one, but it
  is also free for an attacker who can wait for a deploy; the durability costs one upsert per
  failure, which is a path that only runs when somebody is guessing.

**Consequences.**

- A protected request is one indexed read and, at most once a day, one indexed update. `renewed_at`
  is nullable: every session that predates migration 7 keeps its expiry and starts its budget at
  `created_at`, so nobody is signed out by the upgrade (`server/db.test.ts` migrates a version-6
  library and checks the row).
- `session.expires_at` is the truth, the cookie is its copy, and the two are re-synchronised by the
  renewal response rather than by a client timer.
- **A stolen session cookie lives as long as somebody keeps using it.** Renewal is usage-based, so
  a token an attacker uses daily is extended daily and never expires; an absolute cap on a
  session's total life, or rotating the token on renewal, is what closes that, and both are
  follow-ups rather than part of this change.
- The throttle outlives the process, so the ten-failure budget is per address per window even
  across a deploy. A load-balanced pair would still share it, because it is in the database — the
  single-process assumption in ADR-0017 is no longer load-bearing for this limit.
- `SESSION_RENEW_HOURS` must stay below `SESSION_TTL_HOURS`. It is not enforced: a larger value
  behaves like the old fixed TTL, which is the safe direction, and `.env.example` says so.
- `server/auth.test.ts` proves the shape with an injected clock: a session used on day two and
  again on day eight is still signed in while its untouched twin is gone, a second request inside
  the same day sends no cookie and leaves `expires_at` and `renewed_at` where they were, the
  renewal's whole `Set-Cookie` is asserted on a streamed `206` from `GET /api/books/:id/file`, a
  second `buildApp` over the same database file still answers `429` with `Retry-After` once the
  budget is spent, a closed window is swept by the owner's next sign-in rather than by the next
  failure, and a distributed burst stays under the row cap.
