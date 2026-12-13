# Architecture

One page. If this file grows past two, it is documenting things that belong in code or in
`DECISIONS.md`.

## Product

A personal virtual library. One user (the owner) signs in, browses a catalogue organised by
metadata, uploads new books, and reads them in the browser (which is also the desktop shell's
window, online-only) or in the Android app. Progress, annotations and the books themselves live
on the server and stay in sync across devices. There is no PWA any more: the worker, manifest
and web offline store were retired when the desktop window made the browser client a renderer
and offline reading moved to Android (ADR-0064).

Formats in the actual library: **EPUB** (5 of 10 files), **PDF** (4), **AZW3** (1).

## Constraints

These drive every decision below:

- VPS with **2 GB RAM and 1 core**. No background workers competing with the request path.
- Single user. No registration, no roles, no multi-tenancy.
- Books are large: the current library is 340 MB, with individual EPUBs at 65 MB and PDFs at 89 MB.
- The reading experience must feel like a reader, not a PDF viewer: typography, margins, themes,
  highlights, position memory.

## Shape

Today only the component sheet exists (`src/`). The target shape is a single repository with two
runtimes:

```
src/            component sheet, served at /components — design system, simulated reading
app/            the web client, served at / — session gate, library, imports, reader;
                online-only, and the renderer the desktop window loads (ADR-0064)
server/         Node/TS + Fastify + SQLite, single process (auth + catalogue shipped), which also
                serves the built client at `/` and `/components` (ADR-0049)
shared/         wire types both runtimes import
mobile/         the Android client: Expo prebuild, native Readium reader, per-book offline
                (ADR-0065); android/ is generated and gitignored
desktop/        the desktop shell's own screen: the address prompt, and nothing else (ADR-0050)
electron/       the shell process: boot, the one address, the two windows and every policy they
                obey, the menu — bundled by esbuild into dist-electron/ (ADR-0051)
e2e/            browser smoke suite: the real app, the real API, the real engine (ADR-0030);
                the sheet is checked from its own registry (ADR-0035)
public/vendor/  pinned foliate-js + patched pdf.js, served as static ES modules (and nothing
                else under public/: no worker, no manifest, no icons — ADR-0064)
```

The sheet is not the app. It is the visual contract the app will consume. Two Vite entries share
the project: the application answers `/`, the sheet answers `/components` (ADR-0027).

## Stack

| Layer | Choice | Why |
| --- | --- | --- |
| UI | React 19 + TypeScript 5.7 + Vite 6 + Tailwind 3 | already in place, token-guarded |
| Server | Node/TS + SQLite (`better-sqlite3`) | one language, types shared with the client, synchronous SQLite is fast on local disk |
| Reading engine | `foliate-js` (client-side) | see below |
| Auth | Fastify 5 + a session row in SQLite, `httpOnly` cookie; a per-device bearer token for the native client | one user; a door, not an identity system (ADR-0011, ADR-0017, ADR-0065) |
| Web client | the same Vite build the server serves, loaded by the browser and by the Electron window | online-only renderer; offline moved to Android when the PWA retired (ADR-0064, ADR-0065) |
| Android | Expo SDK 58 (prebuild, no EAS) + `react-native-readium` 5.3.0, StyleSheet on generated tokens | a native reader and a real offline store, where the web's worker was a second app (ADR-0065) |
| Desktop shell | Electron 45 + electron-builder 26, the process bundled by esbuild | a window on the owner's own origin, so the app needs no second copy of the data (ADR-0050, ADR-0051) |

## The reader

**Client-side rendering.** The server only stores and serves bytes; the browser (and the phone)
parses and paginates. On a 1-core box this is the difference between a usable reader and a busy
loop. The web surface below is `foliate-js`; Android is a second, native surface on Readium,
covered under *Android app* — the two share the catalogue, the routes and `shared/reader.ts`,
not an engine or a position dialect.

`foliate-js` is vendored at `78914aef` under `public/vendor/foliate-js/` and loaded lazily as a
module script (ADR-0021). It handles EPUB, MOBI/AZW3, FB2, CBZ and PDF (through pdf.js) with **one
reader surface**, which is why it won: `BookPage`, `ReaderToolbar`, `TableOfContents` and
`AnnotationsPanel` map to both formats with a single position model. Readium would have meant two
readers and two models to reconcile.

The app side is `app/screens/ReaderScreen.tsx`: it opens the file from the authenticated route —
a PDF by byte ranges, an EPUB or AZW3 whole (ADR-0033) — creates `<foliate-view>`, attaches
`load`/`relocate` before `open`, then calls `init({ showTextStart: true })`. `ReaderToolbar`
drives page turns, `TableOfContents` drives `goTo(href)`, and `ReaderSettings` is applied through
renderer attributes (margins, gap, zoom) and an after style sheet (theme, type size, line height).
PDF and fixed-layout EPUB open in the fixed-layout renderer: canvas, zoom only.

Measured on this machine against the real library with headless Chromium, by the prototype that
preceded the app. The numbers are a record of that validation, not a benchmark the repository
re-runs:

| Book | Format | Size | Sections | TOC | Open |
| --- | --- | --- | --- | --- | --- |
| AZW3 | azw3 | 0.3 MB | 42 | 13 | 395 ms |
| Barbellion | epub | 0.5 MB | 28 | 9 | 374 ms |
| Smullyan | pdf | 6.9 MB | 254 | 7 | 580 ms |
| Kafka | epub | 10.2 MB | 16 | 8 | 419 ms |
| Eviston | epub | 15.7 MB | 78 | 15 | 393 ms |
| Kleppmann | epub | 20.6 MB | 25 | 18 | 426 ms |
| Pixel Logic | pdf | 48.5 MB | 242 | 15 | 744 ms |
| Xu vol. 2 | epub | 65.4 MB | 39 | 16 | 508 ms |
| Murphy grammar | pdf | 82.8 MB | 364 | 22 | 732 ms |
| Murphy essential | pdf | 89.1 MB | 294 | 23 | 876 ms |

### Layers of styling

Three independent surfaces, controlled three ways:

| What | How |
| --- | --- |
| Toolbar and controls | **Ours.** The engine ships no UI — its demo viewer is a demo, not a component library |
| Margins, columns, page size, flow | element attributes: `flow`, `gap`, `margin`, `max-inline-size`, `max-block-size`, `max-column-count` |
| EPUB font, colour, background | `renderer.setStyles([before, after])` — the after sheet wins with `!important` and survives chapter changes |
| PDF page | nothing. Canvas; only zoom, plus an optional invert for dark mode |

`setStyles` beats publisher CSS that uses `!important` (verified against a hostile fixture), but
the drop cap in that same fixture survived, which is the behaviour we want: override the reading
surface, not the publisher's details.

### Positions and annotations

- EPUB: **CFI** (`epubcfi(/6/10!/4/2,/3:0,/3:90)`), computed with `view.getCFI(index, range)`.
- PDF: **two**, on purpose. Progress and bookmarks store the base page CFI
  (`view.getCFI(section)`); a highlight or a note stores the range CFI of the selection, with the
  page as its index. Fixed layout answers the same `create-overlayer` / `getContents()` contract
  as the paginator, so one painter draws both formats, and a re-rendered pdf.js page is handed a
  fresh painter because its rebuild kills the old ranges (ADR-0034).
- Progress is written from `relocate`, debounced 900 ms, flushed on close/pagehide, and keyed by
  book id (ADR-0022). The client's capture time orders the writes: the server stores it in
  `progress.captured_at` and refuses an older one, answering `applied: false` (ADR-0023), and
  returns it as `capturedAt`. **Opening a book is a read, not a write**: both readers fetch the
  stored row before they open the file, and the engine's opening relocate (or the programmatic
  resume) is not queued as a capture. The first write is a real move (ADR-0072).
- Annotations: `view.addAnnotation()` emits `draw-annotation`; the app draws a highlight from the
  returned rects. The engine re-adds annotations for each section on `create-overlay`.
- An annotation's **id is minted by the client**, a v4 UUID, because a highlight can be made with
  no network and needs an identity before it can be sent. The server stores it verbatim and a
  replayed `POST` lands on the row it already made (ADR-0037).
- A saved CFI is resolved against the opened book before `init`; if it does not resolve, the book
  opens at the text start.
- **Two dialects, one column pair.** `progress` and `annot` carry `dialect` — `'cfi'` (the
  default, every pre-existing row) or `'locator'` (migration 15, ADR-0066). The string stays in
  `cfi` either way and is opaque to the server. The web writes CFIs; Android writes Readium
  locator JSON. Neither reader tells the owner which device a note came from (ADR-0083): the web
  places a locator row by its chapter and paints the ones whose selected text it can find
  (deriving a CFI in memory); Android places a CFI row by the spine item its `/6/N` step names and
  jumps to the passage by searching for its excerpt inside that chapter, without painting it.
  What converges across the engines is `fraction`/`section`, the place inside the chapter, capture
  time and the excerpt: the web reopens a locator progress in the chapter its href names, placed by
  the locator's own `progression` (ADR-0086), and the phone opens a CFI progress in the chapter
  `section` names or `href` matches, placed inside it by the same measure — `chapterFraction`, the
  fraction of the chapter's own resource, which is the only page scale the two engines compute the
  same way. The whole-book `fraction` names the chapter at best: the engines weigh a book on
  different scales (ADR-0066, ADR-0072, ADR-0084, ADR-0089). A row also carries `href`, the
  resource of its chapter in the writer's own form, which both readers match as a resource so the
  derived `section` is not the only witness (ADR-0087).

**A CFI is only valid inside its own book.** Keying positions by anything other than the book id
produces `setEnd: parameter 1 is not of type 'Node'` as soon as a second book opens.

### What the engine gives for free

`epubcfi.js` (serialise/compare), `overlayer.js` (highlight, underline, squiggly, strikethrough,
outline), `progress.js` (section and TOC progress), footnotes, TTS, search, OPDS. We use a small
subset; the rest is available when the app needs it.

## Authentication (shipped)

`server/` boots with `npm run start`, the client with `npm run dev` (Vite proxies `/api`).
One owner row, one credential, sessions in SQLite. No registration endpoint exists.

| Route | Cookie | Answers |
| --- | --- | --- |
| `POST /api/auth/login` | sets `library_session` | `200` + user, `401` generic, `429` with `Retry-After` |
| `POST /api/auth/logout` | clears it | `204`, deletes the row |
| `GET /api/auth/me` | requires it | `200` + user, `401` |
| `POST /api/auth/device` | username/password (throttled like login) | `201` + `{ token, device }` once; only the hash is stored |
| `GET /api/auth/devices` | cookie or bearer | the owner's live devices (no hashes) |
| `DELETE /api/auth/devices/:id` | cookie or bearer | `204`; revokes that device (idempotent) |
| `GET /api/health` | — | `{ ok: true }` |

- **Password:** scrypt (`N=2^15, r=8, p=1`, 32-byte key, 16-byte salt) in the format
  `scrypt$N$r$p$salt$key`. Created and rotated by `npm run auth:create`, never by the client.
- **Sessions:** the cookie carries 32 random bytes; the database stores only the SHA-256. The TTL
  is seven days from the **last renewal**, and a session slides at most once a day
  (`SESSION_RENEW_HOURS`), so an ordinary protected request is still one indexed read and no write;
  the renewal re-sends the cookie with the new `max-age`. An idle session still expires. Rotating
  the password deletes every session (ADR-0017, narrowed by ADR-0041).
- **Cookie:** `HttpOnly`, `SameSite=Lax`, `Secure` when `COOKIE_SECURE`/production, `Path=/`.
- **Login throttle:** 10 failures per IP per 15 minutes, `429` afterwards, counted in the
  `login_failure` table so ten failures survive a restart; expired rows are swept on the next
  attempt and the table is capped, so a distributed burst cannot grow it without bound. A spent
  budget still admits one attempt every ninety seconds (the window over the limit), so a shared
  address cannot lock the owner out of their own library while an attacker buys nothing (ADR-0048).
- **CSRF:** no token. The cookie is `SameSite=Lax` and every mutating route only accepts
  `application/json`, which a cross-site form cannot send without a preflight we never allow.
- **One owner by construction:** `user.id` is `check (id = 1)`; there is no `owner_id` anywhere.
- **Device tokens (Android):** `POST /api/auth/device` verifies the same credential and mints a
  `ldt_` token (32 random bytes, base64url); the database keeps only its SHA-256, as with the
  cookie (ADR-0065). The guard reads `Authorization: Bearer` **first and alone** — an invalid
  bearer is a `401`, never a fall-through to a cookie beside it — and only a request with no
  `Authorization` header reaches the cookie. A token's expiry is **fixed** at mint
  (`DEVICE_TOKEN_DAYS`, 90 by default; it does not slide), revocation is a `revoked_at` stamp
  listed nowhere, and rotating the password (`upsertOwner`) revokes every device token with
  every session. `last_used_at` moves at most once an hour, so a lookup stays a read.

## Catalogue (shipped)

Upload, import, browse, edit and delete — all behind the session.

| Route | Does |
| --- | --- |
| `POST /api/books` | multipart `file`: stream, hash, detect, import, dedup |
| `GET /api/books` | one page of summaries, newest first: `q`, `format`, `genre`, `needsReview`, `sort`, keyset `cursor`, `limit` (60 by default, at most 200); answers `nextCursor`, `total`, `totalBytes` and the genre facet (ADR-0039) |
| `GET /api/books/:id` | detail, including `originalName` and `language` |
| `PATCH /api/books/:id` | `title`, `authors[]`, `subjects[]`, `genres[]`; replaces lists |
| `DELETE /api/books/:id` | row, bytes and both covers, then prunes shared rows |
| `GET /api/books/:id/file` | the book bytes: session-guarded stream, `ETag`, single ranges |
| `PUT /api/books/:id/cover` | multipart `cover`: the owner's image, sniffed, replacing the previous one; `?coverVersion=` is the precondition, `409 cover_conflict` when it moved (ADR-0044, ADR-0080) |
| `DELETE /api/books/:id/cover` | drops the owner's image; the file's own cover comes back |
| `GET /api/books/:id/cover` | the jacket in force (owner's image, else the file's) with a versioned `ETag`, `private` cache; `?w=` one of `COVER_WIDTHS` renders it at that width (ADR-0053) |
| `GET /api/books/:id/progress` | the saved position or `null`, carrying the client capture as `capturedAt` when the write had one (ADR-0072), the chapter's resource as `href` when the row names one (ADR-0087), and the place inside that chapter as `chapterFraction` when the writer measured one (ADR-0089) |
| `PUT /api/books/:id/progress` | upsert `cfi`, `dialect` (default `'cfi'`), `fraction`, `section`, `href` (the chapter's resource) and `chapterFraction` (the place inside it), the last two cleared by a winning write that omits them; forward-only on `captured_at`; answers the stored row and `applied` |
| `GET /api/books/:id/annotations` | one page of this book's bookmarks, highlights and notes, newest first: keyset `cursor`, `limit` (200 by default, at most 500); answers `nextCursor` (ADR-0047) |
| `POST /api/books/:id/annotations` | create one annotation, idempotent on the client's id (`201`, `200` on a replay) |
| `PATCH /api/books/:id/annotations/:annotationId` | edit note or colour; forward-only on `captured_at` and on the row version the draft was read from (`baseUpdatedAt`); answers the stored row and `applied` (ADR-0078) |
| `DELETE /api/books/:id/annotations/:annotationId` | remove one annotation |

Storage, all under `DATA_DIR`:

```
data/books/<xx>/<sha256>.<ext>            never the client file name
data/covers/<sha256>.<ext>                the cover the file carried (EPUB only), capped
                                          at 1200 px on the way in (ADR-0052)
data/covers/<sha256>-<image>.<ext>         the owner's own image, beside it (ADR-0044),
                                          or page one of a PDF, painted in the client (ADR-0045)
data/tmp/                                 upload staging, same filesystem as books/
```

A rendition (`?w=`, ADR-0053) adds no file: it is the stored cover through Lanczos at the width a
box paints, memoised in memory and never written, so the data directory is exactly the library.

The table is the authority, and `npm run gc` is how that is checked: it lists every file under
`books/` and `covers/` that no row names — an unlink a read-only volume refused, a crash between a
delete's commit and its unlink — and `--delete` removes the ones old enough not to be an import
still landing (ADR-0075). An unlink that fails for any reason other than `ENOENT` is logged, never
counted as a clean delete.

| Format | Metadata source | Cover |
| --- | --- | --- |
| EPUB | `container.xml` → OPF `dc:title`, `dc:creator`, `dc:subject`, `dc:language` | manifest `cover-image`, `<meta name="cover">`, `cover.*`, base name |
| PDF | `/Info` object (literal, or inside a compressed object stream behind an xref stream), XMP fallback | page one, rendered in the client and kept as the owner's image (ADR-0045); the drawn jacket until it lands |
| AZW3 | MOBI full name, EXTH 100 / 105 / 503 / 524 | none — generated on the client, or the owner's image (ADR-0044) |

Rules that are not optional:

- **Format from bytes**, never extension or declared MIME.
- **A file that imports nothing still imports.** Title falls back to the file name,
  `needsReview` turns on; the file is never rejected for bad metadata.
- **Dedup by SHA-256**; a re-upload answers the existing book with `duplicate: true`.
- **Authors are ordered many-to-many**; `person` is canonical with a `sort_name`.
- **Delete is hard** and prunes unreferenced `person` / `tag` rows.
- **Limits are configuration**: `MAX_UPLOAD_MB` (200), enforced while streaming; a cover has its
  own, `MAX_COVER_MB` (8), applied per request (ADR-0044).
- **A cover is stored at the size it is drawn at, and served at the width it is painted.** Both
  write paths (the import's extracted jacket and the owner's image) pass through
  `server/import/cover.ts`: an image whose longest edge exceeds 1200 px is scaled down, flattened
  onto paper and re-encoded JPEG q88/4:4:4 with an unsharp mask; anything inside the cap is kept byte
  for byte, and a 2100×2756 PNG handed to a browser without a usable GPU would be point-sampled into
  speckle rather than filtered (ADR-0052). Reading is the other half: the shelf packs jackets
  176–212 px tall — 117–141 CSS px wide — the drawer draws 128 and the edit form 80, so the cover
  route renders the stored file at one of `COVER_WIDTHS` (128/192/320/448), the client turns that
  ladder into `srcSet` and its box into `sizes`, and no compositor is ever asked to reduce a jacket
  more than 1.4× (ADR-0053).
- **Downloads are private and revalidatable**: the file route streams with the SHA-256 as
  `ETag`, answers one range (`206` / `416`) and never mounts `data/books/` publicly
  (ADR-0020). The PDF reader is the range client; an EPUB is still fetched whole (ADR-0033).
- **A write is durable when its answer leaves the server, and a backup is a snapshot.** WAL stays,
  and `synchronous = FULL` fsyncs the log before a commit is acknowledged: a queued annotation the
  phone deleted on a 2xx (`mobile/lib/offline/sync.ts`) cannot be a frame a power cut rewinds.
  Shutdown folds the log back with `wal_checkpoint(TRUNCATE)`, and the README's backup takes a
  SQLite snapshot of the database beside the frozen `books/` and `covers/`, never a `tar` of the
  live volume — a WAL read at a different instant than its database is a stale log SQLite discards
  (ADR-0074). A restore is checked by reading the archive back — `gzip -t` over the stream, then
  `pragma integrity_check` over the database it holds — never the live database beside it, and
  `server/db.test.ts` pins the pragmas plus the shutdown checkpoint: a second connection is held
  open across the close, so the checkpoint and not the last-connection close is what that test
  proves.

## Client (shipped)

`app/` is one Vite entry served at `/`, no router. It asks `/api/auth/me` once, shows
`LoginScreen` or the library, and keeps the cookie as the only source of session truth. It is
**online-only** (ADR-0064): the same build is the desktop window's renderer, so it registers no
worker, keeps no offline store and queues no writes. Everything below that needs a network is
true of it; offline reading is Android's section, not this one's.

- **LibraryScreen** — a **Continue reading** `Shelf` (unfinished books, most recently read first,
  real fraction and the file's own cover), then every loaded book on the same `Shelf` with `rows`:
  jackets packed into as many rows as the width holds, one plank per row, each book's position
  where it has one. The server answers one page of 60; `Load more` appends the next one and the
  header counts the filtered total, not the page. Search (title/authors/subjects/genres), format,
  genre and `needsReview` are query parameters, so a chip narrows the library rather than the
  loaded page. The rail is a
  second, tiny query sorted by the progress clock. `BookSummary` carries `progress` /
  `lastReadAt` (ADR-0026, ADR-0039).
- **Covers** — `CoverArt` from a derived tone/motif, with the jacket in force on top
  (`BookCover`'s `coverSrc`): the owner's own image, else the one the file carried, else the
  generated art, never an empty box. The jacket is asked for at the width it is drawn
  (`coverSrcSet` + `coverSizes`, ADR-0053). An image is applied from the edit dialog the moment it
  is chosen, and the URL carries the jacket's version so a replaced cover is not a cache hit
  (ADR-0019, ADR-0026, ADR-0044). A **PDF has no cover object**, so page one is painted by the
  vendored pdf.js over the range source (`app/lib/pdfCover.ts`) and uploaded through the same
  route: at import in the background, and on demand from the edit dialog's `Use page 1`
  (ADR-0045). What is stored is a cover the shelf can paint — 640 px for the client's own JPEG,
  never more than 1200 px for anything, whatever the file carried (ADR-0052).
- **Upload** — one file at a time over XHR (progress needs it), cancellable, sequential.
- **Reader** — `?book=<id>` replaces the library; a PDF is opened by byte ranges
  (`app/lib/reader/range.ts`), EPUB and AZW3 are downloaded with byte progress, and both are
  handed to the engine as a file-shaped source. TOC drawer, reading settings, page turns, keyboard
  arrows and a download link; `Escape` closes the reader unless a drawer or popover owns it.
- **Memory** — on open the reader fetches the saved position and annotations, resolves a CFI
  against this book (a locator is never resolved as one), and drops a CFI that no longer resolves;
  a locator progress reopens in the chapter its href names and on the place its own `progression`
  puts it, through the engine's `renderer.goTo` — the whole-book fraction is another engine's
  weighing and is only the fallback for a row the locator cannot place (ADR-0086). Relocations are
  written back after
  900 ms and flushed on close/pagehide. Text selections create highlights or notes on both formats:
  a flowable EPUB inside reflowed text, a PDF inside the page's text layer (ADR-0034). A scanned
  page has no text to select, so it gets page bookmarks and nothing else. A create goes straight
  to the API under the id the client minted; there is no queue and no *Not synced* state here.
- **Session loss** — any `401` from a catalogue call signs the app out instead of showing a
  broken screen.
- **Offline** — none, on purpose (ADR-0064). The worker, manifest, IndexedDB store and
  `localStorage` snapshots are deleted; a dead network is a failed load, classified by the
  desktop shell (ADR-0055) or an error here. The offline implementation that was ADR-0031's
  subject now lives on Android, in a different shape (SQLite + files, next section).
- **Two devices on one book** — a position is one row per book, so the newest capture wins; both
  readers read that row on open and adopt it when it is newer than their own, and a device whose
  write was refused adopts the stored row. An annotation set converges per id, and a delete is a
  tombstone carrying the moment it was captured, so a queued create replayed afterwards cannot
  resurrect what the other device removed. Neither difference reaches the client as a conflict
  prompt: the server orders the writes and the next list read is the merge (ADR-0040, ADR-0072).
  Across engines the position string itself does not converge — only `fraction`/`section`, the
  chapter's own fraction and capture time do, and the two engines weigh a book differently, so the
  page inside a chapter rides on `chapterFraction` (ADR-0066, ADR-0089, gap 6).

## Android app (shipped)

`mobile/` is a second client against the same API, not a port of the web one: Expo SDK 58.1.2 +
React Native 0.88.2 with `expo prebuild` (`mobile/android/` is generated, gitignored, rebuilt by
CI; core-library desugaring is a local mod in `mobile/app.config.js` because the installed
`expo-build-properties` 58.0.12 schema has no such flag — Readium 3.3.0's AAR metadata refuses
to build without it). No EAS. `version` comes from the root `package.json`; `versionCode` is
`major*10000 + minor*100 + patch`. The engine is `react-native-readium` 5.3.0 (Readium Kotlin
3.3.0 + pdfium, Nitro modules): `compileSdk` 37, `targetSdk` 36, `minSdk` 24, Kotlin 2.3.20,
JitPack for Readium (ADR-0065).

- **Connection** — Setup takes the server address, Login signs in once with username/password,
  and the app stores the minted device token in the platform secure store (never the password).
  Every call carries `Authorization: Bearer`; a `401` signs the phone out. **Sign out** revokes
  the token when reachable, forgets it, and keeps the local store. **Change server** flushes the
  queued writes first and refuses the change when they cannot be sent, offering *discard N
  changes and continue* as the one destructive way past that refusal — for a library that no
  longer exists, in Settings and in Setup alike (the second is the one that matters when the old
  address is what stopped the phone) — then forgets the token and resets the store (`reset()`):
  catalogue, positions, annotations, queues and book files all belong to the server that served
  them (ADR-0079).
- **Reader** — EPUB in Readium's navigator, native selection with Moss/Sage/Sand/Opal/Note, highlights as
  Readium decorations, an editable note composer, a filterable annotations panel with the sheet's
  cards (kind icon, place, colour, *Not synced*, excerpt, note, edit/delete), TOC, and settings
  (size 16–28 mapped to Readium's multiplier, line height, light/sepia/dark) persisted in
  `expo-sqlite/kv-store`. On open it reads the library's position and adopts the newer capture,
  so the desktop's later row is not lost; opening writes nothing — `openingVerdict` tells a settle
  from a move and recognises the resume by the place the engine landed on, not by a key
  (ADR-0085). Progress debounces 900 ms and flushes on background and unmount. A PDF opens
  through pdfium **read-only** — Android's PDF navigator exposes no selection — under the
  standing notice *PDFs are read-only on Android.
  Highlights and notes live in the desktop app*; bookmarks work in both formats. AZW3 is not
  read: `ReaderRoute` answers *AZW3 can only be read on the desktop app* (ADR-0066). A CFI row
  written by the web is placed by the chapter its spine item names, its note is editable, and it
  is never painted; the jump searches for its excerpt inside that chapter and falls back to the
  chapter's start (`mobile/reader/readerLogic.ts`, ADR-0083).
- **Offline (Android only)** — SQLite (`library.db`: a `meta.origin` row naming the server the
  rows belong to, a catalogue capped at the newest 1000 and never a book saved on the phone,
  positions, annotations, three queues) plus files: a saved book's bytes in `documentDirectory`,
  an unsaved open's in `cacheDirectory` (evictable, deleted without ceremony). The origin decides
  replay from reset: a flush only posts to the server the rows were written for, and a store
  claimed by another address is left behind rather than replayed into it (ADR-0079). Removing a
  saved book deletes its file and row only; its position and annotations stay. An annotation
  change is one exclusive transaction with its queue entry written first, so a kill between the
  two is a replay, never a silent loss (ADR-0073). Queues flush progress first, then annotation
  creates, then deletes: one progress entry per book (newest capture wins), a `409` create
  superseded by a tombstone dropped, a `404` delete counted as done, a `401` stopping the whole
  flush, other `4xx` dropped as permanent refusals, network/`5xx` keeping their place. A create
  the library accepted becomes a `live` queue entry the moment a newer copy is still waiting, so
  the edit replays as a `PATCH` (a second `POST` would answer with the stored copy and change
  nothing). A refused create keeps its row and text marked unsent, and the pass is reported
  (*Sync now* says how many were refused and what happened to each — kept here, coming back on
  the next refresh, or discarded — how many another device removed, and how many are still
  waiting once the pass drained the queues). Triggers: app foreground, session landing, mount, the
  network coming back, and every 30 s while a write is queued — the platform's
  internet flag is not evidence about the library, so a pass is attempted whenever there is a
  session (`mobile/lib/offline/`, ADR-0073). A catalogue row is deleted when the copy passes its
  bound or when a walk of the whole library (an unfiltered shelf paged to its last page) no
  longer names it, in batches of at most 500 ids per statement so a full prune stays inside
  SQLite's bound-variable ceiling on older devices; a saved book is never deleted (ADR-0079).
- **Visual system** — `scripts/make-mobile-tokens.mjs` generates `mobile/theme/tokens.ts` from
  `src/lib/palette.json`, the `:root`/`.dark` blocks of `src/index.css` and `tailwind.config.js`;
  `scripts/check-tokens.mjs` scans `mobile/` too (hex, `[NNpx]`, `text-[`, `shadow-[`, numeric
  `fontSize`). Pure `StyleSheet`, no NativeWind; display type is the system serif (Fraunces is
  not in the APK). Icons are generated by `scripts/make-mobile-icons.mjs`.
- **Release** — `scripts/android/release.mjs` prebuilds, injects the env-fed signing config
  (`sign.mjs`) into the generated Gradle file, and builds the signed APK + AAB into
  `dist-packages/`; `release.yml`'s `android` job supplies JDK 17, the Android SDK and the four
  `ANDROID_*` secrets, and `publish` needs `[package, android]`. The R8 keeps for
  `com.reactnativereadium.**` and `org.readium.**` are load-bearing: without them the release
  build crashes entering the reader and debug never reproduces it (ADR-0067).

## Desktop shell (shipped)

`electron/` is a window over the owner's server, **not** a second library: the origin is the app,
and the shelf inside the window is the same client the browser gets, from the same `dist/` build
(ADR-0050). The process is TypeScript — `main.ts` boots and owns the one validated origin,
`config.ts` is the address parser and `desktop.json`, `probe.ts` asks `/api/health`, `windows.ts`
creates both windows and applies every policy, `menu.ts` is the menu bar, `state.ts` remembers the
rectangle — bundled by esbuild into `dist-electron/main.cjs` and `preload.cjs` (ADR-0051). The
origin is `LIBRARY_URL`, else `desktop.json` in `~/.config/Library`; window size and place persist
beside it in `window.json`, the zoom does not.

The setup window loads the shell's own bundle (`desktop/` built into `dist-desktop/`) from the
privileged `app://library/` scheme, whose handler serves the CSP as a response header. The library
window is **remote content**: no preload at all, `nodeIntegration` off, `contextIsolation` on, the
renderer sandboxed, every permission request and check denied, `<webview>` prevented. The only IPC
is three channels (`desktop:state`, `desktop:probe`, `desktop:connect`) exposed as
`window.libraryDesktop` by the preload the setup window alone gets, and the main process answers a
sender that is not that window's `webContents` with a refusal. What remains is navigation policy:
same origin replaces the document, `blob:`/`data:`/`about:` pass because that is how the engine is
handed a chapter (ADR-0021), any other `http(s)` or `mailto` leaves for the system browser at most
once per three seconds, every other scheme is refused, a new window is denied and opened
externally, and a download lands in the platform download directory under the last path component
of the name `Content-Disposition` gave it, `(n)`-suffixed when the name is already taken. A
main-frame load of the origin in force that fails is classified in `policy.ts` — nothing answered,
or a certificate this machine refuses, or neither — and puts the setup window back with that
sentence and the failing address on it, the library window closed rather than kept on Chromium's
error page behind it; the setup window's own `app://` loads have no handler to recurse into
(ADR-0055). There is no worker to answer an offline boot any more (ADR-0064).

Three platforms, each packaged on a runner of its own OS: `deb` and `AppImage` on Linux, a
`dmg` on macOS, and an assisted per-user NSIS installer on Windows, all from `electron-builder`
into `dist-packages/` with the icon set each platform requires (`icon.png`, `icon.icns`,
`icon.ico`, redrawn by `scripts/make-icons.mjs`) — locally by `desktop:build` (or
`desktop:build:mac` / `desktop:build:win`), or by `.github/workflows/release.yml` from a
`v*.*.*` tag, whose three-leg matrix builds each installer where its tools live, whose
`android` job adds the signed APK and AAB, and whose publish job (`needs: [package, android]`)
adds one `SHA256SUMS` over all of them and creates the GitHub Release (ADR-0054, ADR-0056,
ADR-0067). The builds are unsigned — macOS states `identity: null` and `notarize: false`
explicitly so CI never half-signs, and Windows simply configures no signing — so Gatekeeper
and SmartScreen each ask their unknown-publisher question until the owner signs with real
certificates, which is a manual step, not a build setting (ADR-0056).
`e2e/desktop.ts` is its check — a real API, a throwaway library, the bundled app, and a window
whose title `xwininfo` reads back — because Playwright drives a browser and this is a process of
its own.

## Data model

Shipped: `user`, `session`, `login_failure`, `device_token`, `person`, `book`, `book_author`,
`tag`, `book_tag`, `progress`, `annot`.

```

user          id (always 1), username, password_hash, created_at, updated_at
session       token_hash (pk), user_id, created_at, expires_at, renewed_at, user_agent
login_failure key (pk: the client address), count, reset_at, probe_at
device_token id (uuid, pk), user_id, token_hash (unique; only the SHA-256),
              label, created_at, last_used_at, expires_at (fixed), revoked_at
person        id, name (unique, nocase), sort_name, created_at
book          id, title, format, path, size, hash, original_name, language,
              cover_path, cover_mime, custom_cover_path, custom_cover_mime, cover_version,
              title_source, added_at, updated_at
book_author   book_id, person_id, position
tag           id, name, kind (genre|subject)
book_tag      book_id, tag_id
progress      book_id (pk), cfi, dialect ('cfi'|'locator', default 'cfi'), fraction,
              section, href (the chapter's resource, in the writer's own form; NULL when
                the writer carried none),
              chapter_fraction (the place inside that chapter, 0-1; NULL when the writer
                measured none — a PDF, an older client), updated_at, captured_at
annot         id (uuid: the client mints it, the server mints one for an older shell),
              book_id, kind, cfi, dialect ('cfi'|'locator', default 'cfi'),
              excerpt, note, color,
              created_at (client clock, clamped to +24 h), updated_at (server clock),
              captured_at (client capture of the content the row holds; NULL when the
                writer carried none, an uncaptured patch keeps the stamp it finds),
              deleted_at (client clock of the delete, clamped; NULL while the row is live)

```

A row with `deleted_at` set is a tombstone: it is not listed, not editable and not an annotation,
it is the record that the id is gone, which is what refuses a queued create replayed after the
delete — `annot_live` indexes only the live ones (ADR-0040).

`progress` and `annot` cascade from `book`; every query carries `book_id` (ADR-0010,
ADR-0022). `renewed_at` is the sliding session's renewal budget, NULL until the first renewal, and
`login_failure` is the throttle that outlives a restart (ADR-0041). Rationale and rejected
alternatives in `docs/DECISIONS.md`.

## Metadata

Automation cannot classify reliably. EPUB carries `dc:creator` and `dc:subject`, but `subject` is
free text and often empty; PDF carries `/Title` and `/Author` only when the producer filled them,
and virtually never a genre.

So: **import what the file claims, mark the rest as unclassified, and let the owner correct it.**
Author is canonicalised with the variants kept; tags accumulate instead of competing. This puts an
edit surface in the app, which is why the component sheet needs input primitives, not just covers.

Genres are the exception to "import what the file claims": a small rule table
(`server/import/genres.ts`) derives them from the subjects at import, inside the closed set in
`shared/books.ts`, deduplicated, in that set's order and capped at five. File text never writes
one; the owner does, in the edit dialog (ADR-0038). Subjects stay the imported, free-text kind and
are never collapsed into genres.

## What is simulated today

| In the sheet | Reality |
| --- | --- |
| Upload progress | timer, no parsing |
| `BookPage` preview | text bars, fixed two pages |
| Library contents | `src/lib/books.ts`, 12 mock books |
| Persistence | `localStorage` via `usePersistentState` |

Do not "fix" these by wiring real parsers into `src/`. The real pipeline lives in the app.

## Deployment (Docker)

One container and a volume (ADR-0049): **`api`** is Node running an esbuild bundle of `server/` +
`shared/` (`npm run build:server`), and the same process serves the built client — `dist/` is copied
into the image and answered by `@fastify/static`, gzipped by `@fastify/compress`. **`library-data`**
is `DATA_DIR`: `library.db` plus the content-addressed `books/` and `covers/`. The reverse proxy is
the box owner's (Nginx Proxy Manager, Caddy, Traefik); `TRUST_PROXY` is `true` in compose because
one is expected in front, and `COOKIE_SECURE` is theirs to set once it speaks HTTPS.

The table below was measured on a 12-core build host under the compose limits, with a 3,300-book
library and sixteen concurrent clients for fifteen seconds, **through the nginx tier ADR-0049
retires**. The API is the same image and the same code, so its cost per request stands; the
per-second figures crossed one more hop than the current deployment has, which makes them a floor
rather than a ceiling. `perf/` is how to replace them.

| | 512 MB / 1 core | 128 MB / 0.25 core |
| --- | --- | --- |
| `GET /api/health` | 4,720 req/s | 1,483 req/s |
| `GET /api/books?limit=60` | 512 req/s · p50 30 ms | 112 req/s · p50 109 ms |
| `GET /api/books?q=book` (every title matches) | 159 req/s · p50 98 ms | 37 req/s · p50 409 ms |
| shelf + detail + cover + progress, one client's mix | 811 req/s | 169 req/s |
| `GET /api/books/:id/file` (a whole EPUB) | 2,188 req/s | 384 req/s |
| `PUT …/progress` | 1,885 req/s | — |

No phase produced an error, a 5xx, a dropped connection or an OOM kill, and the cgroup's peak
stayed under the ceiling in all of them (82 MB of a 128 MB cap, 127 MB of 512 MB). The process
itself grows with the work, not the library.

A real Chromium against the same 128 MB / 0.25 core stack: sign in and the shelf in 1.2 s, an EPUB
opens in 1.1 s, and the 2 MB PDF paints its first page in 1.1 s over **eight** `206` responses,
and no request fails. That check is `perf/browser.mjs`, and it is the one that found the
deployment bug below. (Measured while the PWA existed; the worker it then exercised is retired
— ADR-0064 — and the API numbers are unaffected.)

The container that now serves both surfaces: **326 MB image**, **~30 MB** of its 512 MB ceiling at
boot (cgroup `memory.current`/`memory.peak`, page cache counted) and **44 MB** after a page load,
**1.1 s** from `docker start` to `Server listening` (measured 2026-12-02 on a 12-core workstation,
`--memory 512m`, empty volume). Its own healthcheck probes `/api` and `/`: a healthy API with an
unserved client is a deployment that answers 404 for the app.

What costs CPU, per request, read from the container's own `cpu.stat`:

- `GET /api/books` first page: **1.8 ms** at 300 books, **~2–2.4 ms** at 3,300 with the search index
  in place (ADR-0046). The page is a keyset; the header's `count`/`sum` is what still scans.
- `GET /api/books?q=…`: **107 ms → ~6 ms** at 3,300 books once the needle is answered by
  `book_search` instead of a `fold()`-per-row scan — and the needle in this table is the worst
  case, because every title matches it (ADR-0046 measures the index itself).
- `POST /api/auth/login`: **130 ms**, mostly scrypt (N=2¹⁵, 32 MiB). Fine for one owner; a burst of
  nine logins a second is a full core.
- `GET` detail/cover/file, `PUT` progress, `POST` annotation: **0.45–0.65 ms** each.
- Uploads stream: a single 180 MB EPUB was accepted in 6 s at 128 MB / 0.25 core with the heap
  flat; three 30 MB uploads at once peaked the cgroup at its 128 MB ceiling in page cache and
  survived, because the bytes never sit in the heap.
- gzip: **0.60 ms** for a 16 KB shelf page (16 KiB → 1.1 KiB) and 6,950 → 3,080 req/s for the 2 KB
  shell, measured with `node:http` keep-alive on the same workstation (2026-12-02). Compression used
  to live in a container with its own CPU budget; it now costs the core the API runs on, which is why
  the type table is narrow and a book is never in it.

The static path on its own, same machine and date, against the built bundle — a shape, not a
ceiling: **6,950 req/s** for the 2 KB shell at twenty keep-alive connections, **4,680 req/s** for the
72 KB app bundle, **1,000 req/s** for the 802 KB `pdf.mjs`; gzipped, **3,080 / 1,740 / 172 req/s**,
with the bytes going 2,002 → 911, 71,722 → 24,055 and 802,160 → 164,704.

Three traps worth writing down. The MIME table is the server's own now, and the vendored engine is
ES modules ending in `.mjs`: served as `application/octet-stream` the browser refuses them and every
book answers "the book could not be opened" while the network looks healthy — and the smoke suite
runs against Vite, which does know `.mjs`, so it cannot catch this. `mime` (behind
`@fastify/static`) does map `.mjs` to JavaScript, `server/site.test.ts` pins the header, and
`scripts/docker-smoke.sh` (run by CI against the built image) asserts it over HTTP. The second: the
image runs a bundle, so a dependency imported only at runtime by a package the bundle keeps
external is a boot error, not a build error — which is why that same smoke starts the container and
signs in rather than only building it. The third: `compress` attaches itself per route when it
boots, so a route declared on the instance before it is never compressed — the API's own routes boot
as a plugin for that reason, and the shelf page is 1.1 KiB instead of 16 KiB on the wire.

Two invariants the old proxy used to hold are now code, because they are easy to lose: a book's
`Range` is never re-encoded (the file route sets `config: { compress: false }`, and no book type is in
the compression table), and no static file advertises a range at all (`acceptRanges: false`) — a
`206` whose body `compress` re-encoded would carry a `Content-Range` counted in uncoded octets.

## Known gaps

The state of the system, not the plan. `BACKLOG.md` decides the order these get fixed in and cites
this list by number.

1. Offline is Android-only and per book. The web client has no offline mode at all (ADR-0064):
   a dead network is a failed load there. On the phone, a saved book carries the annotation list
   the device last read, so an offline open draws the highlights, notes and bookmarks it already
   had — plus the creates still waiting to send, minus the removals it already decided. The copy
   is as fresh as the last read: a row another device deleted while this phone was offline is
   shown until the network returns. Two devices on the same book converge on one position and one
   annotation set after both reconnect (ADR-0040). An unsaved open's bytes sit in the cache
   directory and may be evicted by the system; only a saved book is promised to survive.
2. The browser coverage is a **smoke** suite, not a matrix. `e2e/app.spec.ts` signs in, imports a
   generated EPUB and PDF, turns pages, follows the TOC, bookmarks, highlights a passage in the
   PDF text layer and proves it survives a reload and a zoom, checks that the position comes
   back, proves a padded PDF opens by ranges and that a closed open stops asking, and proves two
   devices converge on one position and one annotation set (convergence, not an exact resume —
   gap 8). Android has its own suite (`mobile/test/`, 115 tests) over the pure queue, dialect and
   settings rules, plus CI's `assembleDebug`. No emulator or device runs in either suite today:
   locally an emulator is banned on this PC outright — the local proof is the types, the Node
   suite and the compile, and the app runs on a physical device instead — while a GitHub runner
   remains free to use one (ADR-0068).
   `e2e/sheet.spec.ts` opens `/components` and holds the visual contract: every section and every
   specimen the registry (`src/catalog/sections.ts`) lists renders with a non-empty stage, one
   overlay is walked with the keyboard (trap, `Esc`, focus restore), and the dark theme really
   swaps the variables. Still one viewport and no golden images, so a token that changes both
   themes identically stays a human review (ADR-0030, ADR-0035).
   `e2e/covers.spec.ts` is the one place the suite measures pixels rather than structure: twenty-four
   fictional jackets (`e2e/cover-fixtures.ts`), from 1×1 to 4000×6000 and from a 13:1 banner to a
   1:13 strip, painted on the shelf at desktop (dpr 1 and 2) and phone (dpr 3) sizes and in the
   drawer; the stored file must stay inside the 1200 px cap, the painted pixels are compared against
   an ideal resample of the rendition the browser chose — read off `currentSrc`, because `srcSet`
   makes `naturalWidth` density-corrected — and that rung must be on the ladder and no more than 2×
   the device pixels the box paints (ADR-0052, ADR-0053). `e2e/desktop-covers.ts` runs the same
   matrix inside the Electron shell, where the compositor is software and an extreme downscale
   really does get point-sampled.
   Server-side security is covered without a browser, by `auth` tests.

3. PDF metadata is best effort: an `/Info` dict behind a compressed object stream is decoded now
   (`server/import/pdf.ts`, ADR-0042), but a dict behind an unusual filter chain or in an encrypted
   file is still reported as missing, and a file over the 6 MB whole-file window is read from its
   two ends only, so a compressed cross-reference is not walked at all. Both cases import, with the
   file name as the title and `needsReview` set. Only an EPUB's cover is extracted from the file;
   a PDF's is page one painted in the client (ADR-0045) and an AZW3's is drawn, because a MOBI
   cover is an image index inside an EXTH record rather than a file to read.

4. The library pages, and search is an index: `book_search` holds one FTS5 trigram row per book
   over the folded title, authors and both tag spellings, and the genre chips probe
   `book_tag(tag_id)` (ADR-0046). What is still O(library) on a shelf load is the header's
   `count`/`sum` — ~0.2 ms at 3,000 books — and the first page's keyset is O(page) by
   construction. The phone's catalogue copy (SQLite, merged by book id) keeps the newest 1000
   books this device has seen, so a cold offline boot on Android shows a smaller shelf than the
   library; paging past the bound drops a book from the copy, unless its bytes are saved on the
   phone — and a walk that reaches the last page deletes the rows of books the library no longer
   has (ADR-0079). The web has no such copy any more.

5. PDF annotations on Android. The phone opens PDFs read-only: Android's PDF navigator exposes
   no selection, so there are no highlights or notes there, only bookmarks and the standing
   notice (ADR-0066). The same book's PDF annotations made on the desktop are locator-less CFIs
   this client cannot paint either (gap 6).

6. Annotations cross engines in one direction. A highlight or note made on Android stores a
   Readium locator; the web lists it, places it by its chapter and paints it by finding the
   selected text in that section and deriving a CFI in memory, falling back to its
   `totalProgression` or its chapter when the text no longer matches (ADR-0072). A highlight made
   on the web stores a CFI the phone cannot resolve past its spine item: Android places it by that
   chapter, jumps to the passage by searching for its excerpt there, and does not paint it. The
   rows, excerpts, colours and notes are all on the server; the phone-side passage stays invisible
   until a CFI→locator mapping exists, though the card no longer says so (ADR-0083).

7. AZW3 on Android. Readium here opens EPUB and PDF; an AZW3 book's route answers *AZW3 can
   only be read on the desktop app* (ADR-0066). AZW3 remains readable in the web/desktop
   reader over foliate-js.

8. Reopening a paginated EPUB at a *range* CFI lands at the start of the range, not where
   the reader stopped: the restore is a page before the fraction the readout showed, so
   turning back or re-saving on reopen can recapture the earlier position (pre-existing, on
   the web reader). The two-device e2e therefore proves convergence at the end of the
   exchange, not an exact match on open. The *other* half of "the same page" — a resume across
   engines — is no longer a gap: a position carries `chapterFraction`, the place inside its
   chapter, and `mobile/test/reader.cross-engine.test.ts` reproduces the owner's report from a
   real book's measured spine and pins the page it now lands on (ADR-0089).
