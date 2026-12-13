# ADR-0092 — No CSRF token, and `SameSite=Lax` is the control

**Status** Accepted · 2026-12-13 · corrects the reason ADR-0017 gives

**Context.** ADR-0017 shipped no CSRF token and argued it in one sentence: the cookie is
`SameSite=Lax` and every mutating route accepts only `application/json`, which a cross-site form
cannot send without a preflight. The second half is false, and it was false when it was written.
`POST /api/books` and `PUT /api/books/:id/cover` accept only `multipart/form-data`, the one body a
cross-site HTML form sends with no preflight at all, so the JSON argument never covered the two
routes that upload bytes. The decision is right; the sentence arguing for it is not, and a reader
of `docs/API.md` would have trusted a protection the API does not have.

**Evidence.** The two routes an old sentence could not cover are the only ones that take a
non-JSON body: `POST /api/books` (`server/catalogue/routes.ts`, the `isMultipart()` check before the
stream) and `PUT /api/books/:id/cover` (the same check beside the image). Both sit behind the session
guard, so a cross-site form's POST arrives without the cookie and is answered `401` before the body
is read. `grep -rn "isMultipart()" server/` is the check that keeps the count at two.

**Decision.** The API carries no CSRF token. What stops a cross-site write is the cookie's
`SameSite=Lax` and nothing else: a browser attaches it to a top-level navigation and to same-site
requests, so a cross-site `POST` — the multipart ones included — arrives with no session and the
guard answers `401` before the body matters. Nothing changes on the wire.

**Consequences.**

- A cookie change that is not `SameSite=Lax`, or a route that has to answer a cross-site browser
  context, ships a CSRF token with it. That is the trigger; a session's lifetime is not.
- The device token is outside this. It is not a cookie, so no browser attaches it on its own, and
  a page cannot read it out of one.
- `docs/API.md` and `docs/ARCHITECTURE.md` state the control as the cookie attribute and name the
  two multipart routes as the exception the old sentence hid. ADR-0017 keeps its text: an accepted
  ADR is history, and its Status line points here.
