# Architecture

One page. If this file grows past two, it is documenting things that belong in code or in
`DECISIONS.md`.

## Product

A personal virtual library. One user (the owner) signs in, browses a catalogue organised by
metadata, uploads new books, and reads them in the browser, in the installed PWA or in the desktop
app. Progress, annotations and the books themselves live on the server and stay in sync across
devices.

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
app/            the application client, served at / — session gate, library, imports, reader
server/         Node/TS + Fastify + SQLite, single process (auth + catalogue shipped), which also
                serves the built client at `/` and `/components` (ADR-0049)
shared/         wire types both runtimes import
desktop/        the desktop shell's own screen: the address prompt, and nothing else (ADR-0050)
electron/       the shell process: boot, the one address, the two windows and every policy they
                obey, the menu — bundled by esbuild into dist-electron/ (ADR-0051)
e2e/            browser smoke suite: the real app, the real API, the real engine (ADR-0030);
                the sheet is checked from its own registry (ADR-0035)
public/vendor/  pinned foliate-js + patched pdf.js, served as static ES modules
public/sw.js    the worker: shell cache, no API responses, engine precached (ADR-0031)
```

The sheet is not the app. It is the visual contract the app will consume. Two Vite entries share
the project: the application answers `/`, the sheet answers `/components` (ADR-0027).

## Stack

| Layer | Choice | Why |
| --- | --- | --- |
| UI | React 19 + TypeScript 5.7 + Vite 6 + Tailwind 3 | already in place, token-guarded |
| Server | Node/TS + SQLite (`better-sqlite3`) | one language, types shared with the client, synchronous SQLite is fast on local disk |
| Reading engine | `foliate-js` (client-side) | see below |
| Auth | Fastify 5 + a session row in SQLite, `httpOnly` cookie | one user; a door, not an identity system (ADR-0011, ADR-0017) |
| PWA | hand-written worker + manifest, explicit per-book offline in IndexedDB | no Workbox, no build step; the shell and a saved book survive a dead network (ADR-0012, ADR-0031) |
| Desktop shell | Electron 45 + electron-builder 26, the process bundled by esbuild | a window on the owner's own origin, so the app needs no second copy of the data (ADR-0050, ADR-0051) |

## The reader

**Client-side rendering.** The server only stores and serves bytes; the browser parses and
paginates. On a 1-core box this is the difference between a usable reader and a busy loop.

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
  `progress.captured_at` and refuses an older one, answering `applied: false` (ADR-0023).
- Annotations: `view.addAnnotation()` emits `draw-annotation`; the app draws a highlight from the
  returned rects. The engine re-adds annotations for each section on `create-overlay`.
- An annotation's **id is minted by the client**, a v4 UUID, because a highlight can be made with
  no network and needs an identity before it can be sent. The server stores it verbatim and a
  replayed `POST` lands on the row it already made (ADR-0037).
- A saved CFI is resolved against the opened book before `init`; if it does not resolve, the book
  opens at the text start.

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
| `PUT /api/books/:id/cover` | multipart `cover`: the owner's image, sniffed, replacing the previous one (ADR-0044) |
| `DELETE /api/books/:id/cover` | drops the owner's image; the file's own cover comes back |
| `GET /api/books/:id/cover` | the jacket in force (owner's image, else the file's) with a versioned `ETag`, `private` cache; `?w=` one of `COVER_WIDTHS` renders it at that width (ADR-0053) |
| `GET /api/books/:id/progress` | the saved position or `null` |
| `PUT /api/books/:id/progress` | upsert `cfi`, `fraction`, `section`; forward-only on `captured_at` |
| `GET /api/books/:id/annotations` | one page of this book's bookmarks, highlights and notes, newest first: keyset `cursor`, `limit` (200 by default, at most 500); answers `nextCursor` (ADR-0047) |
| `POST /api/books/:id/annotations` | create one annotation, idempotent on the client's id (`201`, `200` on a replay) |
| `PATCH /api/books/:id/annotations/:annotationId` | edit note or colour |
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

## Client (shipped)

`app/` is one Vite entry served at `/`, no router. It asks `/api/auth/me` once, shows
`LoginScreen` or the library, and keeps the cookie as the only source of session truth.

- **LibraryScreen** — a **Continue reading** `Shelf` (unfinished books, most recently read first,
  real fraction and the file's own cover), then every loaded book on the same `Shelf` with `rows`:
  jackets packed into as many rows as the width holds, one plank per row, each book's position
  where it has one. The server answers one page of 60; `Load more` appends the next one and the
  header counts the filtered total, not the page. Search (title/authors/subjects/genres), format,
  genre and `needsReview` are query parameters, so a chip narrows the library rather than the
  loaded page; `Offline` stays client-side because the saved set is a device fact. The rail is a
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
- **Memory** — on open the reader fetches the saved CFI and annotations, resolves the CFI
  against this book, and drops it if it no longer resolves. Relocations are written back after
  900 ms and flushed on close/pagehide. Text selections create highlights or notes on both formats:
  a flowable EPUB inside reflowed text, a PDF inside the page's text layer (ADR-0034). A scanned
  page has no text to select, so it gets page bookmarks and nothing else. A create the API cannot
  take yet is queued with the id it was minted with, and the drawer marks the card as not synced
  until the flush lands.
- **Session loss** — any `401` from a catalogue call signs the app out instead of showing a
  broken screen.
- **Offline** — the worker precaches the shell and the engine, `/api/*` is never cached, and a book
  is downloaded only when the drawer says so (`app/lib/offline.tsx`). Bytes live in IndexedDB, the
  catalogue/name/position snapshots in `localStorage`; the annotated set of a saved book is kept
  beside its bytes and written on every read and every accepted write, so an offline open draws the
  drawer that book had (ADR-0043); a position, an annotation or a removal captured without a
  network queues and flushes on `online`; the shelf filter `Offline` lists what is on the device
  (ADR-0031, ADR-0037).
- **Two devices on one book** — a position is one row per book, so the newest capture wins and a
  device whose write was refused adopts the stored row; an annotation set converges per id, and a
  delete is a tombstone carrying the moment it was captured, so a queued create replayed afterwards
  cannot resurrect what the other device removed. Neither difference reaches the client as a
  conflict prompt: the server orders the writes and the next list read is the merge (ADR-0040).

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
of the name `Content-Disposition` gave it, `(n)`-suffixed when the name is already taken.

Linux only: `deb` and `AppImage` from electron-builder into `dist-packages/` (gap 9) — locally
by `desktop:build`, or by `.github/workflows/release.yml` from a `v*.*.*` tag, which adds
`SHA256SUMS` and publishes the GitHub Release (ADR-0054).
`e2e/desktop.ts` is its check — a real API, a throwaway library, the bundled app, and a window
whose title `xwininfo` reads back — because Playwright drives a browser and this is a process of
its own.

## Data model

Shipped: `user`, `session`, `login_failure`, `person`, `book`, `book_author`, `tag`, `book_tag`,
`progress`, `annot`.

```

user          id (always 1), username, password_hash, created_at, updated_at
session       token_hash (pk), user_id, created_at, expires_at, renewed_at, user_agent
login_failure key (pk: the client address), count, reset_at
person        id, name (unique, nocase), sort_name, created_at
book          id, title, format, path, size, hash, original_name, language,
              cover_path, cover_mime, custom_cover_path, custom_cover_mime, cover_version,
              title_source, added_at, updated_at
book_author   book_id, person_id, position
tag           id, name, kind (genre|subject)
book_tag      book_id, tag_id
progress      book_id (pk), cfi, fraction, section, updated_at, captured_at
annot         id (uuid: the client mints it, the server mints one for an older shell),
              book_id, kind, cfi, excerpt, note, color,
              created_at (client clock, clamped to +24 h), updated_at (server clock),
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
opens in 1.1 s, and the 2 MB PDF paints its first page in 1.1 s over **eight** `206` responses. The
service worker installs, so the precached engine is served correctly, and no request fails. That
last check is `perf/browser.mjs`, and it is the one that found the deployment bug below.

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

1. Offline is per book. A saved book carries the annotation list this device last read, so an
   offline open draws the highlights, notes and bookmarks it already had — with no *Not synced*
   badge, because they are in the library, the library is simply unreachable — plus the creates
   still waiting to send, minus the removals it already decided (ADR-0043). The copy is as fresh as
   the last read: a row another device deleted while this one was offline is shown until the
   network returns. Two devices on the same book converge on one position and one annotation set
   after both reconnect (ADR-0040). A saved PDF opens offline on its first try: pdf.js and the
   standard fonts are warmed when the book is saved. Its CMaps (169 files, 1.7 MB of CJK tables) are
   not, so a CID-font PDF caches that table on its first online open (ADR-0036).
2. The browser coverage is a **smoke** suite, not a matrix. `e2e/app.spec.ts` signs in, imports a
   generated EPUB and PDF, turns pages, follows the TOC, bookmarks, highlights a passage in the
   PDF text layer and proves it survives a reload and a zoom, checks that the position comes
   back, proves a padded PDF opens by ranges and that a closed open stops asking, and then saves a
   book, kills the network, boots the shell from the worker, reads the saved copy and makes a
   highlight that only syncs on reconnect.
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
   construction. The
   `localStorage` catalogue snapshot keeps the newest 1000 of every book this device has seen,
   merged by book id and never narrowed by a search, so a cold offline boot shows a smaller shelf
   than the library; paging past the bound drops a book from the copy (a book is written into it
   when it is saved for offline reading, so the Offline chip finds what the device holds).
5. The worker's navigation cache is not scoped to the app. `public/sw.js` caches every navigation
   first, so opening the component sheet once — `/components/`, same origin, same worker — leaves the
   sheet stored under a key the installed app asks for; opened offline, the app shows the sheet. The
   fix is one condition (only `/` is a navigable shell) and it is not in the Docker change that found
   it. Found while reviewing ADR-0049; nothing else depends on it.
6. The touch palette is not hardened against the engine's own page handling. A selection is read on
   `selectionchange` and `touchend`, but the vendored paginator also handles `touchend`: it schedules
   `snap()` in a `requestAnimationFrame`, which emits a `relocate`, and the reader clears the palette
   on every relocate. Chromium runs the engine's frame before the reader's 10 ms read; WebKit can run
   the read first, so on a WebKit browser the palette can open while the finger is down and be torn
   down when it lifts (5 of 20 touch lifts in a harness that measured the two callbacks, against 20 of
   20 the other way in Chromium). The same
   pending read outlives a real page turn and can reopen the palette with the previous page's CFI,
   and a colour tapped inside the 250 ms `selectionchange` debounce saves the range from before the
   last handle move. The smoke suite cannot see any of this: the touch test dispatches `pointerdown`
   and `selectionchange` but never `touchstart`/`touchend`, so a break in that branch ships green.
   Two smaller consequences of the same policy: with the palette unfocused (the touch and pen paths),
   Escape reaches the frame's key handler and closes the reader instead of the palette, and the
   no-focus rule itself has no assertion. Found reviewing the touch fix (#46); nothing else depends
   on it.
7. The palette's anchor ignores the fixed-layout renderer's CSS scale. `readSelection` maps a range as
   `frameRect.left + rect.left`; for a pre-paginated EPUB the iframe carries `transform: scale(zoom)`
   and the range rect stays in unscaled pixels, so the palette is displaced by the zoom factor (up to
   a page width) at any zoom but 100%. PDF pages are exempt because pdf.js scales the iframe itself
   (`onZoom`). The formula predates the touch path, and no test opens a fixed-layout EPUB at all.
   Found reviewing the touch fix (#46).

8. The desktop shell has no failure page of its own. Electron does report a failed load —
   `loadURL`'s promise rejects and the main process logs `[library] could not load …` — but nothing
   is drawn from it: the window keeps Chromium's own error page and the way out is the menu
   (*Change server…*, `Ctrl+Shift+S`, and *Reload from server*). A `did-fail-load` handler could
   tell a dead address from a certificate the machine refuses — the two want different sentences —
   and put the setup window back; that is the shape the fix would take. Once the worker has the
   shell, an offline open is the PWA's offline open (ADR-0031), which is why this is narrow. Found
   while building ADR-0050; restated for the Electron port (ADR-0051).
9. The desktop shell ships for Linux only. macOS and Windows need their own `electron-builder`
   targets, the icon set each of them requires (`electron/assets/icon.png` is one 512 px PNG
   today) and a CI matrix; the process itself is portable — `CmdOrCtrl` accelerators, every path
   from `app.getPath` — so the work is packaging, not design. Found while building ADR-0050;
   unchanged by the port (ADR-0051).
