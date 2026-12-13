# ADR-0081 — A sign-out the server never saw is reported, not assumed

**Status** Accepted · 2026-12-14 · amends ADR-0041, and the web half of ADR-0040 and ADR-0072

**Context.** Four paths in the web client read "the request did not happen" as "the thing
happened". Two of them were about the credential, two about a write's answer.

1. `signOut` swallowed a failed `POST /api/auth/logout` and still rendered the door. The row is
   deleted and the cookie cleared by that request alone (`server/auth/routes.ts`), and the row's
   life is usage-based (ADR-0041), so the cookie that survived the failure still resolves on the
   next launch — and the Electron shell keeps that jar in its own profile (ADR-0050). The owner was
   told a session was over while a sliding credential stayed live in the jar.
2. A `401` on any reader write called `signOut`, which set the status to `anonymous`, and `App`
   replaced `ReaderScreen` with `LoginScreen`. The pending position had already been taken out of
   its ref before the send, and the note dialog lived in the component that was unmounting, so a
   page turn or a saved note that met a rotated credential (ADR-0041) lost the position and the
   typed text with no message.
3. The compensating delete of a create the owner removed while it was in flight was
   fire-and-forget, and its failure was swallowed. When it lost a network blip the row stayed live
   on the server, absent from the reader, and came back painted on the next open.
4. A refused progress write (`200 { applied: false }`) was dropped on purpose. The stored capture
   can be ahead of this device's clock — the server clamps a fast client's stamp to
   `now + 86_400_000` — so the web could read a whole session into a row the library kept
   refusing, with the toolbar advancing and the shelf frozen.

**Decision.**

- **A sign-out reports whether the session ended.** `signOut()` answers `false` when the request
  failed, and only then clears the user and the status; `LibraryScreen` keeps the shelf and says
  *still signed in* in a `danger` toast. The button is still there, so the retry is one tap. The
  response is the outcome, not the intent.
- **A `401` ends the local session, a failed sign-out does not.** `expire()` drops the user and the
  status after the server has already refused the cookie — there is nothing left to end and no
  request worth sending. Every `401` handler on the shelf and in the dialogs reads through it.
- **A `401` in the reader keeps the reader.** It stops progress writes, puts the refused snapshot
  back in the queue and opens a full-screen sign-in — the sheet's `LoginScreen` in a portal at
  `z-overlay`, focus-trapped, no Escape — over the still-mounted book. The note dialog is hidden
  rather than closed, so its text survives; signing in sets the writes going again and flushes the
  retained position. *Keep reading without saving* is the explicit way past it.
- **A failed sign-in no longer changes the status.** `signIn` used to set `anonymous` on a refusal;
  on the gate that is where it already was, and over the reader it was what unmounted it.
- **The compensating delete is awaited.** A failure puts the created row back in the list and says
  *the removal did not reach the library*; its `deletedAt` is stamped after the create's capture,
  which is the same ordering rule `removeAnnotation` already uses.
- **A refused progress write is read.** If the stored capture is ahead of this device's clock, a
  `danger` notice says the position is not being saved — once per session, through
  `notifyProgressFailure`, like every other write that will not happen.

**Rejected.**

- **Retrying the sign-out until it lands.** Nothing in the client can tell a dead link from a
  restarting API, so a loop would spin silently; the tap is the retry, and the message says why.
- **A toast instead of a sign-in form over the reader.** It reports the loss without undoing it: the
  position is only re-issued while the reader is mounted, and the form is the only way back without
  unmounting it.
- **Persisting the note draft in `localStorage` keyed by id.** The reader never unmounts now, so
  nothing is lost to an expiry; a stored draft would outlive the book and the decision, and a later
  open would resurrect text the owner had abandoned.
- **Adopting the stored row into the reader on a refusal.** Android adopts it (ADR-0040) because it
  reopens a book; the web is mid-page, and jumping the engine would move the page under the
  owner's eyes. The next turn's capture is real time, so once the stored capture is not in the
  future the two sides agree again — the readout was never the thing out of order.
- **Seeding the next capture from the stored one.** A stored capture sitting exactly on the server's
  clamp cannot be exceeded by any client, because the clamp caps it too; for a stored value merely
  ahead of this clock, the next capture is already bigger. It buys nothing and writes a
  future-dated stamp authored here.
- **Refusing a capture more than a few minutes ahead on the server.** This is the real cure for a
  broken phone clock vetoing the web for a day, and it is a change to the guard ADR-0023 and
  ADR-0072 decided, with the phone's queue to re-test. The web no longer lies about the refusal;
  the server keeps its clamp until someone takes that on.

**Consequences.**

- The shelf and the reader can no longer claim a credential is over while the jar still resolves it;
  the door is shown when the server has answered the logout, or when it has refused the cookie.
- A session that dies mid-read costs a password, not the page or the note; the position the refused
  write carried is re-sent on the next successful sign-in, and the note waits in its dialog.
- A deletion that does not land is visible again — the row returns and the toast says so — instead
  of an annotation the owner believes is gone reappearing after a reload.
- A capture the library refuses because the stored one is ahead of this clock is reported once. The
  position still does not land until real time passes the stored capture; a broken clock can hold
  the row for up to `CAPTURE_SKEW_MS` (24 h).
- `e2e/app.spec.ts` pins the five: a `503` on the logout leaves the shelf and its alert, and the
  same tap ends the session once the API answers; a `401` on a page turn shows the prompt over the
  mounted reader and the retained position reaches the library after sign-in; a note whose save
  meets a `401` is still in its dialog after the password and lands on the next press; a refusal
  with `capturedAt` a day ahead says *clock is behind the library* exactly once across two turns;
  and a compensating delete answered `503` puts the row back, after which it can be deleted for
  real.
- **What is not fixed.** A note (or a highlight) whose `POST`/`PATCH` is refused with `401` keeps
  its text in the dialog but is not re-sent automatically: pressing Save again after signing in is
  the owner's call, because only they know whether the text is still what they mean. The server's
  capture clamp is unchanged, so the pathological phone clock still holds the row until real time
  passes it — the web now says so instead of discarding the answer.
