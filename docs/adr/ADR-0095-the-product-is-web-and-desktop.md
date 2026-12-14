# ADR-0095 — The product is web and desktop

**Status** Accepted · 2026-12-13 · retires the Android client of ADR-0065

**Context.** ADR-0065 added a native Android client, and by the time it worked it was four second
things in one tree. A **second engine**: React Native + Readium Kotlin, against the foliate tree the
web reader runs (ADR-0007, ADR-0021). A **second store**: `library.db` plus saved files, with its own
queue, schema versions and reset rules (ADR-0073, ADR-0079). A **second release channel**: prebuild,
a signing transform, a keystore outside the repo, a signed APK and AAB on every tag (ADR-0067), and a
nightly channel build beside it (ADR-0094). And a **second credential**: a bearer token per device,
fixed at mint, hashed at rest, revocable (ADR-0065).

The bill was in the gates, not the lines. The Android checks were the most expensive in the
repository — R8 keeps whose loss only a signed release build witnesses (ADR-0067), a signed release
actually opened in the reader, `prebuild` + `assembleDebug`, and a ban on the one machine that could
have run the thing locally (ADR-0068) — and they covered one user, who already had the desktop. Every
one of them was a check that proved an artifact rather than a behaviour. Meanwhile the client that
ships on three operating systems is the web reader inside the shell (ADR-0050, ADR-0064): one engine,
one `httpOnly` session cookie, one container. The dialect machinery of ADR-0066 existed only to let a
second engine write a position string the server never interpreted and every reader had to filter.

**Decision.**

- **`mobile/` is gone**, with `scripts/android/{release,sign}.mjs` and
  `scripts/make-mobile-{tokens,icons}.mjs`, and the root scripts that drove them: `typecheck:mobile`,
  `test:mobile`, `tokens:mobile`, `tokens:mobile:check`, `android:release`, `icons:mobile`.
- **The Android channel goes with it.** `.github/workflows/nightly.yml` (ADR-0094) is deleted, along
  with CI's `mobile` job and its `mobile` path filter, `release.yml`'s `android` job, and the
  `ANDROID_*` secrets and keystore that only those jobs read.
- **Device bearer tokens are removed end to end.** `server/auth/device.ts`, `POST /api/auth/device`,
  `GET /api/auth/devices`, `DELETE /api/auth/devices/:id`, the `Authorization: Bearer` branch in the
  guard and `DEVICE_TOKEN_DAYS` all go; migration **19** drops the `device_token` table. The only
  credential the server accepts is the sliding `httpOnly` session cookie (ADR-0011, ADR-0041).
- **A position is always a foliate CFI.** `dialect` (`'cfi' | 'locator'`) leaves `shared/reader.ts`
  with `PositionDialect` and every doc comment that explained it. The `progress.dialect` and
  `annot.dialect` columns stay in SQLite as legacy, with the `'cfi'` default they were created with —
  migrations are append-only, and rewriting a column to say what the code already says is not worth a
  table rebuild — but nothing writes any other value.
- **The web reader no longer knows a locator exists.** `app/lib/reader/locator.ts` is deleted: no
  parse, no listing by text, no paint, no resume for a Readium locator. `ReaderScreen` resumes a row
  from its CFI.
- **Kept on purpose.** `href` and `chapterFraction` stay on the wire, because the web reader writes
  them itself (ADR-0087, ADR-0089). Capture-time ordering stays exactly as it was (ADR-0040,
  ADR-0078, ADR-0023): it now orders two browser sessions on the same book instead of a browser and a
  phone.

**Consequences.**

- **There is no offline reading anywhere in the product any more.** The web client is an online-only
  renderer (ADR-0064) and the shell loads it; a book is read while the server is reachable, full
  stop. ADR-0012's explicit per-book download, ADR-0031's service worker and the phone's store were
  the three attempts, and all three are now retired. On a plane, the library does not open.
- **A `locator` row already stored stays in SQLite and is unreadable.** It is not a CFI, so the
  reader cannot place it, and nothing falls back to the fields beside it: a saved *position*
  written by the phone opens the book at its **start** — `resolveNavigation` refuses the string and
  `section`, `href` and `fraction` are not consulted — and a *highlight* written by the phone is
  listed with no place and never painted, because the one mechanism that could place it (search the
  chapter for its excerpt, ADR-0072, ADR-0076) was deleted with the file that held it. The row, its
  excerpt, its colour and its note remain in the database; nothing reads the string again. Rows in
  the other direction are unaffected: a CFI was always the web's own.
- **`device_token` is dropped by migration 19**, and with the guard branch gone, an `Authorization`
  header is not a credential at all: a phone still holding an `ldt_` token is answered `401` on every
  route, which is the honest answer to a client that no longer exists.
- **Anyone running the phone build has nothing to update to.** The last APK is the last one that will
  ever exist: no successor is signed, no channel build appears, and the store on that device keeps
  whatever it had. Its writes no longer reach the library, and the library's new writes never reach
  it.
- **What the gates took with them.** R8 keeps, the signed-release crash in ADR-0067 and the two
  standing notices the phone showed — PDFs read-only there, AZW3 desktop-only — stop being things
  to verify, because there is no second platform with a different navigator. The four foliate
  patches (ADR-0059–0063) and the PDF fixes (ADR-0015, ADR-0034) are untouched — they were never
  the phone's.

**Supersedes.** ADR-0065, ADR-0066, ADR-0067, ADR-0068, ADR-0073, ADR-0076, ADR-0079, ADR-0085,
ADR-0086, ADR-0091, ADR-0093 and ADR-0094 are retired whole: each decided a piece of the native
client, its store, its release or the locator that only it could write, and none of them survives a
product with one engine. ADR-0012, ADR-0040, ADR-0069, ADR-0072, ADR-0077, ADR-0084, ADR-0087 and
ADR-0089 survive in part, and their status lines say which half died.
