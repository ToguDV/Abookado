# ADR-0071 — An address is asked before a password is

**Status** Accepted · 2026-12-11

**Context.** The phone's setup screen stored any address that *parsed* and moved straight to the
sign-in form. Whether anything was listening at that address was learned by `POST
/api/auth/device` — the first request that carries a password — after the owner had typed one,
and a wrong port reached that form as a 20 s timeout with the password already spent. The
desktop shell has never worked that way: `electron/probe.ts` asks `/api/health` before a window
opens, and the setup screen turns its verdict into *No library answered* plus *Connect anyway*
(ADR-0055). The phone had the same route and never asked.

**Decision.**

- **The phone asks the address first.** `probeServer` in `mobile/lib/api.ts` calls
  `GET /api/health` — the one route that answers without a credential — with a 6 s ceiling
  instead of the 20 s a request gets, because this runs while somebody waits on a form.
  `SetupScreen` runs it after the address validates and **before** `setServer` stores anything:
  an address nothing answers is not saved and does not open the sign-in form. The sentence
  stays under the fields, so the fix is at hand.
- **Three failures, three sentences.** Nothing answered (the address, the port or the server:
  the one the owner can act on), something answered and is not a library (an HTTP status —
  usually a port that belongs to another service), and a library that answered `ok: false`
  (not ready). Collapsing them into "could not connect" is what sends people hunting for the
  wrong problem.
- **The sign-in form repeats the check, quietly.** `LoginScreen` probes on mount and shows the
  same sentence when the stored server stopped answering. It does not block the form: a
  password typed while the network came back must still work, and the form's own error path is
  unchanged.
- **The probe carries no token.** It runs before one exists, and `/api/health` is public by
  design (`server/app.ts`). The desktop's probe stays as it is — it classifies more (DNS,
  refused, TLS, a certificate this machine refuses) because it feeds a window that must explain
  why it did not open (ADR-0055).

**Consequences.**

- A wrong address costs a 6 s wait and a sentence under the field, not a password, a request
  and a 20 s timeout. A right one costs one extra round trip on setup and on sign-in — both
  against a box on a LAN.
- The setup screen can no longer store a server that is down. That is the point, and it is also
  the cost: setting the phone up while the server is off is not possible, and the sentence says
  why.
- `mobile/test/api.test.ts` pins the three verdicts and that no `Authorization` header is sent;
  the desktop's `probe.test.ts` keeps its own table.
