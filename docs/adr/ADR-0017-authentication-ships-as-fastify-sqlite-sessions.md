# ADR-0017 — Authentication ships as Fastify + SQLite sessions

**Status** Accepted · 2026-11-29 · the two-root arrangement is superseded by ADR-0027, the
session TTL and the login throttle are narrowed by ADR-0041, and the CSRF justification is
corrected by ADR-0092

**Context.** ADR-0011 fixed the model — one credential, session in an `httpOnly` cookie, no
registration — and ADR-0013 fixed Node/TS + SQLite. Neither said what verifies the credential,
where sessions live, or how the credential is created without a registration screen. The repo had
no server at all, and the client needed to stop being only a component sheet.

**Decision.**

- **Fastify 5** over bare `node:http` or Express. It gives hooks, JSON-schema body validation and
  `inject()` for tests; `node:http` would have meant hand-writing all three, Express would have
  added middleware for what Fastify already does.
- **Sessions are rows in SQLite**, not signed stateless cookies. A row makes logout real (deleting
  it kills the session) and password rotation revoke everything, at the cost of one indexed read
  per protected request. The cookie holds 32 random bytes; the table holds only their SHA-256, so
  a database leak cannot be replayed as a cookie.
- **Fixed seven-day TTL, no sliding renewal.** One write per login instead of one per request on a
  1-core box; the cost is signing in again after a week.
- **The credential comes from a CLI**, `npm run auth:create [--reset]`, which prompts without
  echoing and writes a scrypt hash (`N=2^15, r=8, p=1`). `user.id` is `check (id = 1)`, so a
  second owner is impossible rather than merely unused.
- **Login throttling in memory**: 10 failures per IP per 15 minutes. A persistent store would be a
  second failure domain; a restart only relaxes the limit.
- **No CSRF token.** `SameSite=Lax` plus JSON-only bodies: a cross-site form cannot send
  `application/json` without a preflight the API never allows.
- **Two client roots in one Vite project**: the sheet stays at `/`, the application at `/app/`
  (its own `index.html`), instead of promoting `src/` into the app. `src/` remains the visual
  contract the app consumes; `shared/auth.ts` holds the wire types both runtimes import.

**Consequences.**

- `npm run build` typechecks both runtimes; `npm test` runs the auth suite against
  `fastify.inject` with in-memory SQLite, so the suite is about one second and needs no server.
- Logout is server-side. Rotating the credential logs out every device.
- The session table grows only with logins; expired rows are pruned on the next login.
- If the library is ever shared (ADR-0011), the first thing to replace is the `id = 1` check and
  the session model, not the hashing.
- The throttle is per process, so a second instance behind a load balancer would multiply the
  attempt budget. That is a consequence of single-process by design (ADR-0013), not an oversight.
