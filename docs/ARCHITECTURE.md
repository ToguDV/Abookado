# Architecture

This file is the map, not the manual: each section states the rule that is not obvious and
points at the home of the detail — `docs/API.md` for the wire, `docs/DEPLOYMENT.md` for running
it, `README.md` for using it, `docs/adr/` for why. It has a budget in
`scripts/check-docs.mjs`; a section that outgrows it belongs in one of those files.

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

One repository, one server and three clients over the same API:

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

The sheet is not the app: it is the visual contract the app consumes. Two Vite entries share the
project — the application answers `/`, the sheet answers `/components` (ADR-0027).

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
loop. The web surface below is `foliate-js`; Android is a second, native surface on Readium — the
two share the catalogue, the routes and `shared/reader.ts`, not an engine or a position dialect.

`foliate-js` is vendored at `78914aef` under `public/vendor/foliate-js/` and loaded lazily as a
module script (ADR-0021). It handles EPUB, MOBI/AZW3, FB2, CBZ and PDF (through pdf.js) with **one
reader surface**, which is why it won: `BookPage`, `ReaderToolbar`, `TableOfContents` and
`AnnotationsPanel` map to both formats with a single position model. Readium would have meant two
readers and two models to reconcile.

The app side is `app/screens/ReaderScreen.tsx`: it opens the file from the authenticated route —
a PDF by byte ranges, an EPUB or AZW3 whole (ADR-0033). The source must keep an `arrayBuffer()`
method: `view.open` tells a file from a finished book by it, and without it `open` throws on
`sections`. It creates `<foliate-view>`, attaches `load`/`relocate` before `open`, then calls
`init({ showTextStart: true })`. `ReaderToolbar` drives page turns, `TableOfContents` drives
`goTo(href)`, and `ReaderSettings` is applied through renderer attributes (margins, gap, zoom) and
an after style sheet (theme, type size, line height). PDF and fixed-layout EPUB open in the
fixed-layout renderer: canvas, zoom only.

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
  returned rects, and the engine re-adds annotations for each section on `create-overlay`. An
  annotation's **id is minted by the client**, a v4 UUID, because a highlight can be made with no
  network and needs an identity before it can be sent; the server stores it verbatim and a replayed
  `POST` lands on the row it already made (ADR-0037).
- A saved CFI is resolved against the opened book before `init`; if it does not resolve, the book
  opens at the text start.
- **Two dialects, one column pair.** `progress` and `annot` carry `dialect` — `'cfi'` (the default,
  every pre-existing row) or `'locator'` (migration 15, ADR-0066) — and the string stays in `cfi`,
  opaque to the server. The web writes CFIs, Android writes Readium locators, and no card names the
  device that wrote a row (ADR-0083). Both clients paint the other's rows: the web derives a CFI from
  a locator's selected text (ADR-0072, ADR-0076), the phone anchors a CFI's excerpt in its chapter
  (ADR-0090). What converges is `section`/`href` (matched as a resource, so
  the derived ordinal is not the only witness — ADR-0087), the capture time and `chapterFraction`,
  the place inside the chapter and the only page scale both engines measure alike (ADR-0089). A
  resume is a chapter first: the web reopens a locator in the chapter its href names, placed by the
  locator's own `progression` (ADR-0086), and the phone opens a CFI in the chapter `section` names
  or `href` matches, placed inside it by `chapterFraction`. The whole-book `fraction` names the
  chapter at best, because the engines weigh a book on different scales (ADR-0084).

**A CFI is only valid inside its own book.** Keying positions by anything other than the book id
produces `setEnd: parameter 1 is not of type 'Node'` as soon as a second book opens.

### What the engine gives for free

`epubcfi.js` (serialise/compare), `overlayer.js` (highlight, underline, squiggly, strikethrough,
outline), `progress.js` (section and TOC progress), footnotes, TTS, search, OPDS. We use a small
subset; the rest is available when the app needs it.

## Authentication

One owner row (`user.id` is `check (id = 1)`), one credential hashed with scrypt (`N=2^15`),
and sessions as rows in SQLite: the cookie carries 32 random bytes and the database stores only the
SHA-256, on a seven-day TTL renewed at most once a day (`SESSION_RENEW_HOURS`). The login throttle
is 10 failures per IP per 15 minutes, counted in a table that outlives a restart; there is no CSRF
token because `SameSite=Lax` withholds the cookie from a cross-site POST, and the two multipart
uploads are no exception to the control: they arrive without it (ADR-0092). Android authenticates
with a per-device bearer token (`ldt_`, only its hash stored, expiry fixed at `DEVICE_TOKEN_DAYS`),
which the guard reads *first and alone*: an invalid bearer is a `401`, never a fall-through to a
cookie beside it. Rotating the password revokes every session and every device token. Routes and
status codes: `docs/API.md`; the ADRs: 0011, 0017, 0041, 0048, 0065, 0092.

## Catalogue

Uploads stream into `data/tmp/`, are hashed and stored content-addressed
(`data/books/<xx>/<sha256>.<ext>`), so identical bytes are one row and one file. The format is
sniffed from bytes, never the extension; a file that yields no metadata still imports, with its
file name as the title and `needsReview` set. Metadata is best effort per format, genres are derived
from subjects by a closed rule table (ADR-0038), and delete is hard: the row, the bytes, both
covers, then the unreferenced `person`/`tag` rows. A cover is capped at 1200 px on the way in and
served at one of `COVER_WIDTHS` on the way out (ADR-0052, ADR-0053); the file route streams with the
SHA-256 as `ETag` and one range at a time, and the reader is its range client (ADR-0020, ADR-0033).
Routes, storage layout, per-format sources and the rules that are not optional: `docs/API.md`.

## Client

`app/` is one Vite entry served at `/`, no router — and it is **online-only** (ADR-0064): the
same build is the desktop window's renderer, so it registers no worker, keeps no offline store and
queues no write. It asks `/api/auth/me` once, shows `LoginScreen` or the library, and a `401` from
any catalogue call signs it out. The library is the sheet's `Shelf` twice — a **Continue reading**
rail and the same shelf with `rows` — over one server page of 60 with `Load more`; search, format,
genre and `needsReview` are query parameters, so a chip narrows the library and not the loaded page
(ADR-0026, ADR-0039). A jacket is drawn at the width it paints and the reader opens a PDF by byte
ranges (ADR-0033, ADR-0053). What the screens do is `README.md`; positions and annotations are
§ *The reader* above.

## Android app

`mobile/` is a second client against the same API, not a port: Expo SDK 58 `expo prebuild` (no
EAS; `android/` is generated and gitignored), React Native 0.88, and `react-native-readium` 5.3.0
on Readium Kotlin 3.3.0 + pdfium — `compileSdk` 37, `targetSdk` 36, `minSdk` 24 (ADR-0065). It
carries per-device bearer tokens, a local SQLite `library.db` and the saved book files: **the only
offline reading in the product** (ADR-0065). The pure rules live in `mobile/reader/readerLogic.ts`
and `mobile/lib/offline/` — queues, capture-time ordering, the prune bounds — and `mobile/test/`
pins them, including the reading size: 16–28, mapped to Readium's multiplier (16 → 1.0, 28 →
1.75). Removing a saved book deletes its file and its `saved_book` row and nothing else: its
position and annotations stay (`mobile/lib/offline/store.ts`). Two limits are real, not
placeholders: a PDF is read-only there and AZW3 is not read at all (ADR-0066). The R8 keeps in
`mobile/app.json` are load-bearing: without them a signed release crashes entering the reader and
debug never reproduces it (ADR-0067). Tokens: `docs/API.md`; usage: `README.md`.

## Desktop shell

`electron/` is a window over the owner's server, **not** a second library: the origin is the app,
and the shelf inside it is the same client from the same `dist/` build (ADR-0050). The setup window
loads the shell's own bundle from privileged `app://library/` and is the **only** window with a
preload: the three IPC channels are answered for its `webContents` alone. The library window is
remote content — no preload at all, `nodeIntegration` off, the renderer sandboxed, every permission
denied, `<webview>` prevented (ADR-0051). Navigation is policy in code: same origin replaces the
document, `blob:`/`data:`/`about:` pass because that is how the engine gets a chapter, any other
`http(s)` or `mailto` leaves for the system browser at most once per three seconds (one navigation
is reported more than once), a new window is denied and opened externally, a download lands under
the last path component of the name `Content-Disposition` gave it (`(n)` when taken), and a failed
main-frame load puts the setup window back with the sentence `policy.ts` classified (ADR-0055).
Installers and signing: `docs/DEPLOYMENT.md`.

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
`login_failure` is the throttle that outlives a restart (ADR-0041).

## What is simulated today

| In the sheet | Reality |
| --- | --- |
| Upload progress | timer, no parsing |
| `BookPage` preview | text bars, fixed two pages |
| Library contents | `src/lib/books.ts`, 12 mock books |
| Persistence | `localStorage` via `usePersistentState` |

Do not "fix" these by wiring real parsers into `src/`. The real pipeline lives in the app.

## Known gaps

The state of the system, not the plan. `BACKLOG.md` decides the order these get fixed in and cites
this list by number.

1. Offline is Android-only and per book (ADR-0064, ADR-0065): the web has no offline mode, so a dead
   network is a failed load. A saved book's copy is as fresh as the last read it made — a row another
   device deleted meanwhile shows until the network returns — and only that copy is promised to
   survive. Two devices on one book converge once both reconnect (ADR-0040).

2. Browser coverage is a **smoke** suite, not a matrix: one viewport, no golden images, and no
   emulator or device locally (ADR-0030, ADR-0035, ADR-0068). `e2e/app.spec.ts` walks sign-in, import,
   page turns, TOC, a PDF highlight surviving reload and zoom, resume, byte ranges and two-device
   convergence; `e2e/sheet.spec.ts` holds every registry specimen, one keyboard overlay and the theme
   swap; `e2e/covers.spec.ts` alone measures pixels, over twenty-four generated jackets (ADR-0052,
   ADR-0053); Android is `mobile/test/` and CI's `assembleDebug`.

3. PDF metadata is best effort: an `/Info` dict behind a compressed object stream is decoded
   (`server/import/pdf.ts`, ADR-0042), one behind an unusual filter chain or an encrypted file is
   not, and a file past the 6 MB whole-file window is read from its two ends only. Both import with
   the file name as the title and `needsReview` set; only an EPUB's cover comes out of it (ADR-0045).

4. Paging and search are indexed, not everything else: `book_search` answers the needle (ADR-0046)
   while a shelf page's `count`/`sum` still scans the library (~0.2 ms at 3,000 books). The phone's
   catalogue copy keeps the newest 1000 books it has seen — a cold offline boot shows a smaller
   shelf, and a full walk deletes the rows the library no longer has (ADR-0079).

5. PDFs are read-only on Android: its PDF navigator exposes no selection, so a PDF gets bookmarks and
   a standing notice rather than highlights or notes (ADR-0066). It applies no decorations either, so
   a desktop PDF highlight is placed by its page and never painted (gap 6).

6. Annotations cross engines in both directions for an EPUB: a locator made on Android is listed and
   painted on the web, by finding its selected text in its chapter and deriving a CFI in memory
   (ADR-0072, ADR-0076), and a CFI made on the web is placed on the phone by its spine item and
   painted at its excerpt, because Readium resolves a decoration by its quote (ADR-0083, ADR-0090).
   A PDF is the exception above: no text surface, no paint.

7. AZW3 on Android: Readium here opens EPUB and PDF, and the route answers *AZW3 can only be read on
   the desktop app* (ADR-0066). The web reader still opens it over foliate-js.

8. Reopening a paginated EPUB at a *range* CFI lands at the start of the range, a page before the
   fraction the readout showed, so turning back or re-saving on reopen can recapture the earlier
   position — an end-of-exchange convergence in the e2e, not an exact resume. The other half is
   `chapterFraction` (ADR-0089).

9. Dragging a selection handle in a paginated EPUB blanks the page for a frame or two, repeatedly:
   the Android WebView scrolls its own viewport, and a resource laid out as CSS columns paints a gap
   mid-column until the offset is snapped back. It is Chromium's
   ([40889650](https://issues.chromium.org/issues/40889650), reported to Readium as #325, #746 and
   #765), it is intermittent, and the app cannot cancel the scroll — `isSelecting` only stops Readium
   being told about it. What the app owns is fixed: a drag writes no position and does not repaint the
   reader's chrome (ADR-0091). A software-rendered emulator is not a witness; it needs a device.
