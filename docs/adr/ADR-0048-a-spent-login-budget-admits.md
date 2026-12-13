# ADR-0048 — A spent login budget admits a probe instead of shutting the door

**Status** Accepted · 2026-12-02

**Context.** ADR-0041 put the login throttle in SQLite and described the failure as the safe one:
"it counts attempts, it never locks the owner out". The code did lock the owner out. The route
asked `retryAfter(key)` **before** authenticating and answered `429` for the rest of the window, so
ten wrong passwords from one address — a phone on a shared carrier NAT, a scanner, a neighbour with
a grudge — kept the right password out for up to fifteen minutes. That is availability of the only
door in the product, decided by someone who is not the owner.

The obvious fix, verifying the password even when the key is blocked, hands an attacker something
else: `scrypt` is the most expensive thing this server does (N=2¹⁵, 32 MiB, ~130 ms of a 1-core
box), and the throttle is what keeps a burst of unauthenticated requests from reaching it. A blocked
key that still pays 130 ms per request is a CPU denial of service with extra steps.

**Decision.**

- **The budget is spent; the door is not shut.** A new `admit(key)` on `LoginThrottle` answers
  `{ admitted: true }` or `{ admitted: false, retryAfter }`. Once the failure count reaches the
  limit, one attempt every **`windowMs / limit`** (90 s with the defaults, never under a second)
  still reaches the password check. A wrong one answers `401` — it was really wrong — and moves the
  probe; a right one clears the row, which is the whole point. Everything in between is a `429`
  whose `Retry-After` is the time to the next probe, so the client's instruction is true rather
  than "come back in fifteen minutes".
- **The cadence is a column, not a timer.** Migration 12 adds `login_failure.probe_at`; the count
  stops at the limit (`min(count + 1, limit)`) so a probe cannot inflate it, and `probe_at` survives
  a restart exactly as the count does. A row written before the migration has `NULL` there and is
  admitted once, which is the behaviour this ADR wants anyway.
- **Nothing else moves.** The key is still the address, the window is still `LOGIN_WINDOW_MINUTES`,
  the table still sweeps itself and stays capped, and a successful login still deletes the row.

**Alternatives considered.**

- **Authenticate first, throttle after.** Removes the lockout and the CPU guard with it: every
  blocked request buys a full scrypt call.
- **An in-memory token bucket for the scrypt calls.** The same effect, and it is the `Map` that
  ADR-0041 replaced precisely because it did not survive a restart; a restart is not supposed to
  refund an attacker.
- **Shortening the window.** It shortens the lockout and the brute-force budget together, and
  fifteen minutes is the documented posture. A cadence is the honest knob.

**Consequences.**

- The owner's worst case is ninety seconds, not fifteen minutes, and it is bounded at any window.
- An attacker's guesses per window roughly double (the ten failures plus ten probes) — one attempt
  every 45 seconds on average, each one 130 ms of the box. A brute force that was already pointless
  against a ten-character password and a 32 MiB KDF stays pointless.
- Tested through the route: a spent budget answers `429` with `Retry-After`, the probe is refused
  before it is due, a wrong probe is `401` and re-arms, a right one is `200` and clears the row, and
  the cadence survives a restart (`server/auth.test.ts`).
