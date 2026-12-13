# Abookado

Personal e-book library — self-hosted, single user, one small VPS.

[![CI](https://github.com/ToguDV/Abookado/actions/workflows/ci.yml/badge.svg)](https://github.com/ToguDV/Abookado/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-4F5D43.svg)](./LICENSE)

Abookado keeps your EPUB, PDF and AZW3 files together with your reading progress and annotations
on a server you own. Three clients read from it: the browser, the desktop shell's window over
the server, and the Android app. Books, positions and highlights live server-side and sync, so
a page opened on the phone continues on the laptop. The browser client is online-only — it is
the renderer the desktop window loads — and offline reading lives in the Android app.

This repository holds all of it:

| Stage | State | Where |
| --- | --- | --- |
| **Design system** — 48 components, light and dark, token-guarded | built | `src/`, documented below |
| **Application** — Node/TS + SQLite server, real reader | auth, catalogue, reader and memory live; the web client is online-only and is the desktop shell's renderer | `app/` + `server/`, shape in [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) |
| **Android app** — Expo (prebuild) + the native Readium engine | shelf, EPUB/PDF reader, per-book offline and sync live | `mobile/` |

The component sheet is the project's visual contract: it runs as a catalogue of isolated
specimens, not a mounted app. Upload and reading are **simulated on purpose** there — see
[What is simulated](#what-is-simulated). The real reader is `app/screens/ReaderScreen.tsx` on top
of the vendored `foliate-js` engine (`public/vendor/foliate-js/`, pinned by SHA); the
measurements and the reasoning are in [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) and
[ADR-0021](./docs/DECISIONS.md).

The sheet is React 19 + TypeScript + Vite + Tailwind 3, with light and dark themes.

### Where to read next

| Document | For |
| --- | --- |
| [`AGENTS.md`](./AGENTS.md) | coding agents: invariants, branch workflow, definition of done |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | product, VPS constraints, stack, data model, gaps |
| [`docs/DECISIONS.md`](./docs/DECISIONS.md) | the append-only ADRs — why, with the evidence |
| [`docs/CONVENTIONS.md`](./docs/CONVENTIONS.md) | the component contract and accessibility checklist |

## Getting started

```bash
npm install
cp .env.example .env  # port, database path, session lifetime
npm run auth:create   # the single credential (typed blind, twice)

npm run dev           # app at http://localhost:5173 · sheet at /components
npm run dev:stop      # kill whatever the dev loop left behind (-- --dry-run to only look)
npm test              # server suite: node:test against fastify.inject
npm run test:smoke    # browser suite: the real app and API, plus the sheet at /components
npm run build         # check:tokens && typecheck (client + server + e2e + shell) && vite build
npm run check:tokens  # token guard (runs as part of build)
npm run icons         # redraws the desktop icons from src/lib/palette.json
npm run typecheck:mobile # tsc for mobile/ alone
npm run test:mobile   # the Android client's suite (no device, no emulator)
npm run tokens:mobile # regenerate mobile/theme/tokens.ts from the sheet's tokens
npm run icons:mobile  # redraws mobile/assets/ launcher icons from src/lib/palette.json
npm ci --prefix mobile # install the Android client's own dependencies
npm --prefix mobile run prebuild # generate mobile/android/ (gitignored; never committed)
npm run android:release # signed APK + AAB into dist-packages/ (needs the keystore env, below)
npm run desktop:dev   # the desktop shell, in a window, against your own server
                      # (closing the window, Ctrl+C or a closed terminal stops
                      #  Vite, the API and the window together)
```

`npm run dev` starts Vite and the API together and proxies `/api` to `127.0.0.1:8787`. `Ctrl+C` in
that terminal stops both; `npm run dev:stop` is for the loop that outlived its terminal — a `tsx
watch` still holding `:8787`, or a Vite whose port is taken.
The **app** (`/`) is the library: sign in, import EPUB/PDF/AZW3, search and filter, open a
book's details, edit its metadata, delete it, and read it. The **sheet** lives at `/components`, so
the visual contract stays browsable without being the product. Credentials and sessions live in `data/library.db` (git-ignored); rotate the
password with `npm run auth:create --reset`, which revokes every open session.

Production runs the API with `NODE_ENV=production npm run start` behind a reverse proxy, with
`COOKIE_SECURE=true` and `TRUST_PROXY=true` once HTTPS is in front.

### Docker

`docker-compose.yml` describes the deployment the constraints describe: one container, one volume,
and your own reverse proxy in front of it (ADR-0049).

```bash
docker compose up -d --build
# once: the single credential, typed blind (the image ships no credential)
docker compose exec api node server/scripts/create-user.js

# app at http://localhost:8787 · sheet at http://localhost:8787/components
docker compose logs -f api
```

- **`api`** — the esbuild bundle (`npm run build:server`), not the TypeScript sources: `node
  server/index.js`, `NODE_ENV=production`, `/data` as the only writable path, no TypeScript loader
  and none of the browser's dependencies in the tree. It also serves the built client: `/` and
  `/components` come from `dist/` in the image, `/api` from Fastify, gzip from `@fastify/compress`
  (ADR-0049). 326 MB image, ~30 MB of its 512 MB ceiling at boot, 1.1 s from `docker start` to
  `Server listening`.
- **`library-data`** — the named volume behind `DATA_DIR`: `library.db` plus the
  content-addressed `books/` and `covers/`. The database is in WAL mode, so it has its own backup
  recipe below instead of a `tar` of the whole volume.

The port is **loopback** (`127.0.0.1:8787`) and the project's network has a stable name
(`library`, or `LIBRARY_NETWORK`). That is not decoration: with `TRUST_PROXY=true` the address the
login throttle counts comes from `X-Forwarded-For`, so the proxy has to be the only way in —
published on every interface, anyone who reaches the port picks their own throttle key with a
header.

#### Backups

`library.db` and its `-wal` are one logical database: a `tar` of the running volume reads them at
two different instants, and a restore whose log does not match the file it was archiving silently
drops every write still in that log (ADR-0074). So the recipe copies the files that are frozen and
asks SQLite for a snapshot of the one that is not — `books/` and `covers/` are content-addressed and
never rewritten in place, so they are safe to walk while that snapshot stands still.

```bash
# the database, from inside the container, while the API keeps serving; the
# SQLite online backup API replaces a previous snapshot of the same name
docker compose exec api node --input-type=commonjs -e "new (require('better-sqlite3'))('/data/library.db').backup('/data/backup.db').then(() => process.exit(0))"

# the snapshot, beside the files that are frozen and safe to walk
docker run --rm -v library_library-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/library.tgz -C /data backup.db books covers

# a restore is verified, not assumed. First the archive itself: the compressed
# stream has to decompress whole, which a transfer that stopped early does not
docker run --rm -v "$PWD":/backup alpine gzip -t /backup/library.tgz

# then the database the archive carries: unpack it and let SQLite read that
# copy, never the live database beside it, which would pass whatever the
# archive holds
docker compose exec api mkdir -p /tmp/restore
docker compose cp ./library.tgz api:/tmp/restore/library.tgz
docker compose exec api tar xzf /tmp/restore/library.tgz -C /tmp/restore backup.db
docker compose exec api node --input-type=commonjs -e "console.log(new (require('better-sqlite3'))('/tmp/restore/backup.db', { readonly: true }).pragma('integrity_check'))"
docker compose exec api rm -rf /tmp/restore

# the snapshot itself is scratch: the archive is the backup
docker compose exec api rm /data/backup.db
```

Stopping the container is the other safe shape: shutdown checkpoints the log into `library.db`
before the process exits, so the three paths can be copied as they lie. They are the whole library
only because that stop was clean, though: a container that was killed, or whose host lost power,
leaves `library.db-wal` behind and `library.db` on its own is then missing the tail of the writes.
`docker compose start` replays that log; stop it again cleanly before copying — and if a
`library.db-wal` is still there afterwards, the stop was not clean and the snapshot recipe above is
the one to use.

```bash
docker compose stop api
docker run --rm -v library_library-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/library.tgz -C /data library.db books covers
docker compose start api
```

#### Your own proxy

TLS, the domain and HTTP/2 belong to what already runs on the box; a second proxy in the compose
would be a container to build, pin and update for no behaviour. Two shapes, depending on where yours
runs.

**Nginx Proxy Manager, in a container** (the usual case): join its network to this one, then proxy to
the service name.

```yaml
# in NPM's compose.yaml, on the app service
services:
  app:
    networks: [library]

networks:
  library:
    external: true   # created by this project's `docker compose up`
```

| Field | Value |
| --- | --- |
| Domain Names | `library.example.com` |
| Forward Hostname / IP | `library` — the service name on the shared network |
| Forward Port | `8787` |
| Websockets Support | off — nothing here upgrades |
| Block Common Exploits | on |
| SSL | request a certificate, **Force SSL** on, HTTP/2 on |

**A proxy on the host** (native nginx/Caddy, or NPM with host networking) uses
`http://127.0.0.1:8787` and needs nothing else.

Then set `COOKIE_SECURE=true` in `.env` and `docker compose up -d`. `TRUST_PROXY` is already `true`
in the compose, and the real client address is what the throttle counts instead of the proxy's.

One line in *Advanced → Custom Nginx Configuration* is worth carrying:

```nginx
proxy_request_buffering off;   # stream to the container instead of spooling 200 MB to disk
```

The body-size limit is usually fine already: NPM ships `client_max_body_size 2000m` in its `http`
block. Plain nginx defaults to 1 MB, and then an import answers `413` from the proxy before the API
ever sees it — set it to at least `MAX_UPLOAD_MB`.

#### Upgrading from the two-container stack

Before this change the compose ran `api` + `web` (nginx) and published **8080**. The `web` service
does not exist any more, and `docker compose up` does not remove a service that vanished from the
file: it stays behind as an orphan, holding its port and happily serving the old client.

```bash
docker compose down --remove-orphans   # takes the old `web` with it
# and delete WEB_MEMORY / WEB_CPUS from .env, plus LIBRARY_PORT=8080 if you set one
git pull
docker compose up -d --build
```

Then repoint the proxy host at the port or the network above, and set `COOKIE_SECURE=true`. A browser
client picks the new build up on its next load. (The PWA was retired in ADR-0064: no worker, no
manifest, no installed web app. Offline reading is the Android app's, below.)

The image is built in stages — the toolchain that compiles `better-sqlite3` never reaches the
runtime, and the browser's dependencies stay out of it because one `package.json` serves both
runtimes, while `dist/` is copied in as plain files. The limits live in compose, so the same image
runs on a laptop and on the 2 GB VPS (`API_MEMORY`, `API_CPUS`, `LIBRARY_PORT`, `LIBRARY_NETWORK`;
see [`.env.example`](./.env.example)). Measured behaviour under those limits is in
[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md#deployment-docker) — the API's numbers under the
ceiling, the static path on a workstation.

`scripts/docker-smoke.sh` is the deployment's own check — the two surfaces, the asset MIME types a
browser refuses to guess, a 404 that must not be the shell, the session door, an import, a byte
range that carries no encoding — and CI runs it against the built image. It stops at the container:
whatever sits in front of it is that proxy's own promise.

### The library screen

The root screen (`/`) after sign-in: a **Continue reading** shelf of the books that are still open (most
recently read first, real position, the file's own cover over the generated jacket), then every
book as a jacket on packed shelves — rows that fit the width, one plank each, filled by a
diacritic-insensitive search plus format and `needsReview` filters — and an import
dialog that uploads one file at a time with real progress. Clicking a book opens a drawer with its
metadata and subjects; from there you can read it, edit title/authors/subjects, put your own image
on the jacket (or take it back off and let the file's cover return), or delete it (with a
confirmation, no trash).

### The reader

Opening a book puts `?book=<id>` in the URL and replaces the library with the reader. A PDF is
opened by byte ranges from the authenticated route, so the first page paints without waiting for
the whole file; EPUB and AZW3 are streamed whole with byte progress (their zip directory sits at
the end). The vendored engine lays both out: EPUB and AZW3 are paginated and styled; PDF (and
fixed-layout EPUB) is a canvas where only zoom applies. The toolbar turns pages, `A−`/`A+` changes
text size or zoom, the drawer holds the table of contents, and the settings popover controls theme,
margins, line height and text size (EPUB) or zoom (PDF). Arrow keys work both in the app chrome and
inside the book iframe; `Escape` closes the reader unless a drawer or popover is open.
`GET /api/books/:id/file?download=1` is the download button.

The reader remembers. On open it fetches the saved position and annotations, resolves the
position against **this** book and drops it if it no longer resolves; when another device wrote a
newer capture, that row is the one it opens (ADR-0072). Relocations are written back after 900 ms
and flushed on close, `pagehide` and `visibilitychange`; the opening relocate and the programmatic
resume are not written, so opening a book never replaces a position nobody moved (ADR-0072).
Selecting a passage opens a small palette: four highlight colours or a note. That works in a
reflowed EPUB and inside a PDF's text layer, and a fixed-layout page keeps a page bookmark as
well. The annotations drawer lists bookmarks, highlights and notes, jumps to them and
edits/deletes them (ADR-0034); the list arrives in pages of 200 and the client walks them, so a
book with a thousand notes is bounded answers rather than one (ADR-0047). A CFI is never reused
across books (ADR-0010, ADR-0022). The Android reader writes positions in a second dialect —
Readium locators, in the `dialect` column. A locator progress is resumed by the chapter its
`href` names and the place the locator reports inside it, never resolved as a CFI; a locator
annotation is placed by the chapter its resource names and painted by
finding its selected text in that section and deriving a CFI in memory, with the whole-book
fraction as the fallback (ADR-0066, ADR-0072, ADR-0083, ADR-0086). No card in the drawer says
which device
made a note: the place, the excerpt, the note and *Go to page* read the same for both.

### The Android app

`mobile/` is a native Android client: Expo SDK 58 with `expo prebuild` (the generated `android/`
project is gitignored and rebuilt, never committed), React Native, and the Readium engine
(`react-native-readium` 5.3.0 on Readium Kotlin 3.3.0 with pdfium; ADR-0065). There is no EAS.
`mobile/app.config.js` takes `version` from the root `package.json` and derives `versionCode` as
`major*10000 + minor*100 + patch` (0.3.2 → 302); `compileSdk` 37, `targetSdk` 36, `minSdk` 24.

Connect once: enter the server address and its port in the two fields the setup screen asks for
(the port is optional — a bare host answers on 8787, a written `http://` keeps 80 — ADR-0069,
ADR-0070), and the screen asks `/api/health` before anything is stored, so an address nothing
answers never reaches the sign-in form (ADR-0071). Then sign in with username and password, and the server mints
a per-device bearer token (`POST /api/auth/device`) that the app keeps in the platform secure
store. The token has a fixed 90-day life (`DEVICE_TOKEN_DAYS`, no sliding) and can be listed and
revoked from another device (`GET`/`DELETE /api/auth/devices[/:id]`); rotating the credential
revokes every token. The web's `httpOnly` cookie is untouched, and a bearer the server refuses
never falls back to a cookie beside it (ADR-0065).

The reader is Readium's, not the sheet's: EPUB opens in Readium's navigator with native text selection and a
menu offering the four highlight colours (Moss, Sage, Sand, Opal) and Note, whose composer edits
the note text; highlights are painted as decorations. The table of contents jumps, and reading
settings (size, line height, light/sepia/dark) persist on the device (`expo-sqlite/kv-store`),
and the chrome is the sheet's icon toolbar and card panels, not a row of text buttons. On open it
reads the stored position and adopts the newer capture; progress is debounced 900 ms and flushed
when the app backgrounds and on unmount, and the first write is a real move, never the opening
page (ADR-0072). Two format limits, both stated in the app: a PDF opens through pdfium but is
read-only — Android's PDF navigator exposes no selection — under the standing notice *PDFs are
read-only on Android. Highlights and notes live in the desktop app*; bookmarks exist in both
formats. And AZW3 is not read here at all: its route answers *AZW3 can only be read on the
desktop app* (ADR-0066).

Positions cross between engines in two dialects: the web writes CFIs, the phone writes Readium
locators as JSON in the same `cfi` column with `dialect: 'locator'`. A stored row is one dialect;
the other reader reads as much of it as it can, and no card says which device wrote the note
(ADR-0083). The web places a locator row by its chapter and paints the ones whose selected text it
can find, deriving a CFI in memory; the phone places a CFI row by the spine item its `/6/N` step
names and jumps to the passage by searching for its excerpt inside that chapter. A resume is a
chapter first, because the engines weigh a book differently: the web reopens a locator row in the
chapter its href names, placed by the locator's own `progression`, and the phone opens a CFI row in
the chapter its `section` names or its `href` matches, placed inside it by `chapterFraction` — the
fraction of the chapter's own resource, the one page scale both engines measure the same way — so
that a resume lands on the page and not at the chapter's start (ADR-0066, ADR-0072, ADR-0084,
ADR-0086, ADR-0089). A row also carries `href`, the chapter's resource in the writer's own form,
which both readers match as a resource: the serial `section` is a derived ordinal and an ordinal is
not the chapter (ADR-0087).

Offline is Android-only and per book. Saving a book downloads its bytes to the app's document
directory; an open that was never saved lands in the cache directory instead. Catalogue,
positions and annotations are rows in a local SQLite database (`library.db`), and writes made
offline queue there: progress by capture time (newest wins), annotation creates before deletes,
a `409` superseded create dropped, a `404` delete treated as done, a `401` stopping the flush.
Queues replay when the network returns, when the app returns to the foreground, and every 30 s
while online work remains. **Sign out** forgets the token but keeps the local store; **Change
server** resets it, because the rows belong to the server that served them.

The visual system is the sheet's, generated: `scripts/make-mobile-tokens.mjs` writes
`mobile/theme/tokens.ts` from `src/lib/palette.json`, the `:root`/`.dark` blocks of
`src/index.css` and `tailwind.config.js`; screens use `StyleSheet` and `useTheme`, no NativeWind.
The display face is the system serif — Fraunces does not travel in the APK
([`docs/CONVENTIONS.md`](./docs/CONVENTIONS.md#7-mobile)). Launcher icons come from
`scripts/make-mobile-icons.mjs` (`npm run icons:mobile`): three books on a shelf, moss on vanilla.

```bash
npm ci --prefix mobile
npm --prefix mobile run prebuild   # generate mobile/android/ (CI does this too)
npm run typecheck:mobile && npm run test:mobile
(cd mobile/android && ./gradlew assembleDebug)   # compile-only: proves the native link, as CI does
```

Locally the app is compiled, never run in an emulator: `assembleDebug` above is the whole local
native proof, the same step CI runs. To run the app, install the APK on a physical Android device.
There is no emulator step on this PC (ADR-0068); an emulator on GitHub's runners is the one place
one is still allowed.

### Android releases

Releasing is the same `vX.Y.Z` tag as the desktop installers. `release.yml`'s `android` job
(JDK 17, the runner's preinstalled Android SDK, `npm ci` at the root and in `mobile/`, then
`npm run android:release`) builds the signed APK and AAB; `publish` now needs `[package, android]`
and adds both to `SHA256SUMS` and the GitHub Release. The artifacts are
`Library-<version>-android.apk` (universal, ~117 MiB) and `Library-<version>-android.aab`
(~77 MiB), with `versionName` from the root `package.json` and `versionCode` derived from it.

The keystore never enters the repo. It arrives as the CI secrets
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and
`ANDROID_KEY_PASSWORD` (alias `abookado`), is decoded only into the runner's temp dir by
`scripts/android/release.mjs`, and signs through `scripts/android/sign.mjs`. The keystore itself
lives outside the repo (`~/.config/abookado`) with a local backup: **back it up** — if it is lost,
an installed APK cannot be updated, because no other key can sign its successor.

One release-only trap: R8 strips the Readium classes the native reader instantiates by
reflection, and the release APK then crashes on entering the reader (`NoSuchMethodException` in
`ReaderViewModel(Publication, Locator)`) while debug never reproduces it. `mobile/app.json` carries
the keeps — `-keep class com.reactnativereadium.** { *; }` and `-keep class org.readium.** { *; }` —
and they stay until a signed release build proves the reader opens without them (ADR-0067).

### Desktop app

The same library in its own window: an Electron app (`electron/`) that opens the server you already
run, so the shelf, the reader, your progress and your notes stay the server's — the window is a
client, not a copy (ADR-0050, ADR-0051).

```bash
npm run desktop:dev     # vite + api + the window, one command (hot reload)
npm run desktop:build   # deb + AppImage in dist-packages/ (on Linux)
npm run desktop:build:mac # the dmg, on macOS
npm run desktop:build:win # the NSIS installer, on Windows
npm run desktop:check   # shell types, then the address, probe, policy and asset tests
npm run desktop:assets  # only the first-run screen, into dist-desktop/
npm run desktop:bundle  # esbuild: dist-electron/main.cjs and preload.cjs
npm run desktop:smoke   # the bundled app against a real server (headless under xvfb-run; LIBRARY_SMOKE_HEADED=1 for a real window)
```

The `electron` package is a launcher rather than a binary: its ~100 MB runtime arrives from
`node node_modules/electron/install.js`, which `desktop:dev` runs the first time and CI runs before
the smoke. Nothing is downloaded twice.

`desktop:dev` starts the dev server if one is not already answering, waits for the API, rebuilds
`electron/` on save and points the window at Vite — closing the window stops the whole tree. With
`DEV_LOGIN=owner:password` in `.env` it also skips the sign-in form: the dev server injects the
credential into the served HTML and never into a build, and the smoke suite clears it because the
login screen is part of what it proves (see `.env.example`).

The first run asks for one address and its port — two fields, because the port is the part a
deployment owns (ADR-0069) — and saves it as `desktop.json` in `~/.config/Library` — the
app's own profile, which is also where Chromium keeps the session cookie;
`LIBRARY_URL` overrides the address for a run and is never written back. Three platforms: `deb` and `AppImage` on Linux, a `dmg` on macOS and an
assisted per-user NSIS installer on Windows, each built on its own OS. What the window will and will not do — the navigation and download policy, the
menu, and why the library window gets no preload — is in
[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) § *Desktop shell*; why it is shaped that way is
ADR-0050, and why it is Electron is ADR-0051.

Releasing is a tag, once the version is on `main`: bump `version` in `package.json` by PR, merge,
then

```bash
git tag vX.Y.Z
git push origin vX.Y.Z
```

`.github/workflows/release.yml` refuses a tag that disagrees with `package.json`, runs
`desktop:check` on each of three OS runners, packages with that OS's `desktop:build` script
(`desktop:build`, `desktop:build:mac`, `desktop:build:win`), builds the signed Android APK and
AAB in its own `android` job, and a publish job that needs `[package, android]` writes one
`SHA256SUMS` over every installer and the Android artifacts and creates the GitHub Release with
the `.deb`, the AppImage, the `.dmg`, the `.exe`, the `.apk`, the `.aab` and the sums attached;
re-running it replaces the assets instead of duplicating the release. A pull-request build never
packages — only the tag ships (ADR-0054, ADR-0056, ADR-0067; Android details under
[Android releases](#android-releases)). The installers are unsigned: macOS asks its usual
unknown-developer question on first open and Windows SmartScreen warns about an unknown
publisher, until the owner signs them with real certificates (ADR-0056).

### Catalogue API

```bash
# with a session cookie in cookies.txt
curl -b cookies.txt -F file=@book.epub http://localhost:8787/api/books
curl -b cookies.txt http://localhost:8787/api/books                    # first page of 60
curl -b cookies.txt 'http://localhost:8787/api/books?q=sebald&format=epub'
curl -b cookies.txt 'http://localhost:8787/api/books?cursor=<nextCursor>'   # the next page
curl -b cookies.txt http://localhost:8787/api/books/1/file -o book.epub
curl -b cookies.txt -H 'Range: bytes=0-1023' http://localhost:8787/api/books/1/file
curl -b cookies.txt -X PATCH -H 'content-type: application/json' \
  -d '{"title":"Fixed","authors":["A. Author"],"subjects":["Essays"]}' \
  http://localhost:8787/api/books/1
```

`GET /api/books` is a page, not the library: `q` (folded, substring, over title, authors, subjects
and genres), `format`, `genre`, `needsReview`, `sort` (`added` or `reading`), an opaque keyset
`cursor` and `limit` (60 by default, at most 200: more is a `400`). The response carries
`nextCursor`, `total`, `totalBytes` and the genres the library holds, so the shelf can say how big
the library is without downloading it (ADR-0039).

Uploads are streamed to `data/tmp/`, hashed, then stored as
`data/books/<xx>/<sha256>.<ext>`; the client file name never becomes a path and identical bytes
are deduplicated. Metadata is imported from EPUB (`dc:*`), PDF (`/Info` — literal or inside a
compressed object stream — with XMP as the fallback) and AZW3
(EXTH); when a file carries none, the title falls back to its name and the API marks it
`needsReview`. EPUB covers are extracted to `data/covers/`; a PDF has no cover object, so page one
is painted by the vendored pdf.js in the browser and kept as the owner's image (ADR-0045); an AZW3
stays generated from the palette until the owner puts an image on the book.
`PUT /api/books/:id/cover` takes that image
(JPEG, PNG, WebP or GIF, sniffed by magic bytes, at most `MAX_COVER_MB`), keeps it beside the
file's own cover, and `DELETE` drops it again (ADR-0044). Both write paths cap the image at 1200 px
on its longest edge — scaled, flattened and re-encoded JPEG; anything smaller is stored untouched —
because a megapixel source handed to a browser without a usable GPU is point-sampled, not filtered
(ADR-0052). `GET /api/books/:id/cover?w=<128|192|320|448>` then answers the jacket rendered at that
width, so the shelf, the drawer and the edit form each get the size they paint instead of
downscaling 1200 px nine times over (ADR-0053); with no `w` the stored file is served untouched.
`GET /api/books/:id/file` streams the bytes behind the session, with the SHA-256 as
`ETag`, `If-None-Match` support, one `Range` at a time and `?download=1` for an attachment. The
reader is the range client: a PDF asks for windows, an EPUB downloads the file.
`DATA_DIR`, `MAX_UPLOAD_MB` and `MAX_COVER_MB` configure the rest.

Reading memory is book-scoped and ordered by the client's capture time: a PUT may carry `updatedAt`
(the moment the position was captured) and the server refuses one that is older than the stored row.
A position or annotation may also carry `dialect` (`cfi`, the default, or `locator`); the string
stays in the `cfi` field either way and the server treats it as opaque (ADR-0066). A position may
carry `href` besides: the resource of the chapter it sits in, in the writer's own form, stored as an
opaque string and cleared by a winning write that omits it (ADR-0087). Device tokens
mint at `POST /api/auth/device` (username/password in, token out once) and authenticate as
`Authorization: Bearer <token>` on every other route, ahead of the cookie.

```bash
curl -b cookies.txt http://localhost:8787/api/books/1/progress
curl -b cookies.txt -X PUT -H 'content-type: application/json' \
  -d '{"cfi":"epubcfi(/6/10!/4/2,/3:0,/3:90)","fraction":0.24,"section":4}' \
  http://localhost:8787/api/books/1/progress

curl -b cookies.txt http://localhost:8787/api/books/1/annotations
curl -b cookies.txt -X POST -H 'content-type: application/json' \
  -d '{"kind":"highlight","cfi":"epubcfi(/6/10!/4/2,/3:0,/3:60)","excerpt":"…","color":"moss"}' \
  http://localhost:8787/api/books/1/annotations
```

## Themes

- `ThemeToggle` (sun / moon) lives in the header and also shows up as a specimen in `Frame`.
- The theme is applied with the `dark` class on `<html>`; colors come from CSS variables
  declared in `src/index.css` (`:root` and `.dark`). Components carry no `dark:` except for
  the tints of small surfaces (badges, search field, active navigation).
- Persisted in `localStorage` (`library-theme`). With no stored choice it follows
  `prefers-color-scheme`. An inline script in `index.html` sets the theme before the first
  paint, so there is no light flash.
- Covers and spines keep their jacket color in both themes: they are "objects", not
  interface surfaces.

| Token | Light | Dark | Usage |
| --- | --- | --- | --- |
| `canvas` | `#EDE9DE` | `#141A14` | Page background |
| `paper` | `#FAF8F1` | `#1F261F` | Cards and surfaces |
| `shell` | `#F4F1E7` | `#1A211A` | Panels, controls, stage |
| `page` | `#FAF8F1` | `#242C24` | Reader page |
| `ink` | `#2B3127` | `#EDE8DA` | Primary text |
| `ink-soft` | `#5C6653` | `#B9C0AF` | Secondary text |
| `ink-muted` | `#626A5B` | `#9AA390` | Labels and metadata |
| `line` | `#E1DAC9` | `#353D33` | Borders and separators |
| `accent` | `#4F5D43` | `#BED2BA` | Accent, focus, primary button |
| `on-accent` | `#FAF8F1` | `#151B15` | Text over `accent` |
| `danger` | `#8A5344` | `#E3B7A6` | Errors, destructive actions |
| `wash` | `#E6ECDC` | `#2A3329` | Control hover |
| `plank` | `#D7CBB2` | `#423C2E` | Shelf front |
| `plank-top` | `#EBE4D3` | `#564F3C` | Shelf top edge |
| `scrim` | `#2B3127` | `#050805` | Modal veil |

## Palette

The five colors from the brief stay exact on covers, spines and brand accents. They live in
`src/lib/palette.json`, the single source of truth imported by `tailwind.config.js`, `App.tsx`,
`Wordmark` and `lib/books.ts`.

| Name | HEX | Usage |
| --- | --- | --- |
| Axolotl | `#6A7A5A` | Accent, spines, brand |
| Morning Blue | `#8DAF9B` | Avatar, soft icons |
| Jet Stream | `#BED2BA` | Accent in dark, fields, progress |
| Dark Vanilla | `#D7CBB2` | Shelf, aged paper |
| Opal | `#AAC4BC` | Borders, progress tracks |

In the interface the accent deepens to `#4F5D43` to meet AA contrast in light mode, and rises to
Jet Stream in dark mode.

## Typography

The whole scale lives in `tailwind.config.js` (`theme.fontSize`, `letterSpacing` and
`lineHeight`). Components carry no `text-[9px]` or `tracking-[0.18em]`: they use the token.
Tailwind's default ramp is disabled, so `text-xs` / `text-sm` / `text-base` do not exist.
`src/index.css` holds the theme variables, the container-query helpers, the disclosure grid,
the native range track/thumb (pseudo-elements cannot be a static class) and the reading-theme
preview colors; everything expressible as a class lives in `tailwind.config.js`.

**12px is the floor.** Nothing in the interface renders smaller: the old `micro` (6px),
`tiny` (7px), `label` (8px) and `body-sm` (12.5px) steps were folded into `eyebrow` and
`body`, and the fluid cover/page sizes carry a `clamp()` minimum of 12px.

| Token | Size | Line height | Usage |
| --- | --- | --- | --- |
| `text-eyebrow` | 12px | 1.35 | mono small-caps labels, badges, spine metadata, folio (the most used) |
| `text-caption` | 12.5px | 1.3 | chips, `Kbd`, page counter, palette hex |
| `text-meta` | 13px | 1.45 | secondary text, hints, tooltips, alert/dialog body |
| `text-body` | 14px | 1.55 | controls, buttons, paragraphs, list options |
| `text-title-sm` | 15px | 1.15 | compact preview, active spine |
| `text-lead` | 16px | 1.5 | inputs (avoids iOS zoom) and smaller titles |
| `text-title` | 17px | 1.3 | card title, expanded preview |
| `text-subtitle` | 19px | 1.25 | dialog title, empty state |
| `text-headline` | 20px | 1.15 | wordmark |
| `text-display` | 22px | 1.15 | section title of the sheet |

Fluid scale (self-sized blocks, not the viewport):

| Token | Size | Usage |
| --- | --- | --- |
| `text-hero` | `clamp(2.8rem, 8vw, 4.4rem)` | sheet headline |
| `text-cover-title` | `clamp(13px, 13.5cqw, 34px)` | title inside the cover |
| `text-cover-meta` | `clamp(12px, 4.4cqw, 15px)` | author / format on the cover |
| `text-page-title` | `clamp(13px, 6.4cqw, 26px)` | reader page title |
| `text-page-kicker` | `clamp(13px, 4.4cqw, 22px)` | chapter numeral |

Below ~72px of cover width 12px type no longer fits, so `CoverArt` drops its lettering
(container query on `.cover-type` in `src/index.css`) and keeps only the motif, edge and
progress bar. That is the only place where text disappears instead of shrinking.

Other tokens in the same file:

- `tracking-tighter/tight/snug` (display) and `tracking-wide/wider/widest/caps/eyebrow/index`
  (mono small caps).
- `leading-flat/cover/display/heading/body` for line heights outside the ramp.
- `duration-fast` (200) / `base` (300) / `slow` (500) and `ease-soft`.
- `z-header` (30) / `popover` (40) / `overlay` (50).
- `max-w-drawer` (320px) and `max-w-popover` (288px).
- `animate-spin` (900 ms linear) for `Spinner`; `animate-slide-start` / `animate-slide-end` for
  `Drawer` (`animate-rise` and `animate-fade` already existed).
- "Object" colors, fixed in both themes: `cover-paper`, `cover-edge`, `cover-accent`,
  `tint-ink`, `vanilla-ink`, `vanilla-ink-dark`.
- `shadow-soft/lift/book` plus details `tab/knob/key/page/page-dark/gutter/spine-line/shelf-top/shelf/plank`.
- `aspect-paper` (1 / 1.414) and `aspect-cover` (2 / 3).
- `max-w-sheet` (1240px) and `max-w-panel` (560px).

`npm run check:tokens` (part of `npm run build`) fails if a `text-[…]`, a `tracking-[…]`, a raw
duration, a raw z-index, a raw shadow or an inline hex in a `.tsx` comes back.

## Visual rules

- No gradients. Depth with soft shadows and flat color planes.
- Covers generated from the palette (type + one linear motif). Zero external images.
- Icon first. Text only when essential: titles, file names, states.
- Hover = short lift + shadow. No long animations, no bounce.
- Visible focus everywhere, focus trap and `Esc` in the modal, `prefers-reduced-motion` respected.
- Selected state fills with `accent`, never marked by faint color alone.

## Components

The sheet shows 48 specimens. `CoverArt`, `ProgressBar`/`ProgressRing` and `PreviewSheet` appear
inside other components and can also be used on their own. `Badge` is the generic marker;
`FileBadge` remains the file-format one. Sections 06–08 (`Primitives`, `Inputs`, `Overlays`) are
the generic kit, with no dependency on the book domain. Section 09 (`Access`) is the composed
screen the app mounts first: `LoginScreen`.

The reader layer (`TableOfContents`, `ReaderSettings`, `AnnotationsPanel`, `ConfirmDialog`,
`Drawer`, `Spinner`, `ToastProvider`) came out of the first round of additions and is now wired
through both the specimens and the real reader: the app mounts `ReaderToolbar`,
`TableOfContents` and `ReaderSettings` directly.

`ToastProvider` wraps the whole sheet in `App.tsx`; `useToast()` must be used inside it. Reader
settings stay controlled: the specimen persists them with `usePersistentState`. An overlay
control can request initial focus with `data-autofocus` (used by `ConfirmDialog` to start on
Cancel).

**The library screen mounts one shelf in two forms.** The **Continue reading** rail is `Shelf` in
its single row; **All books** is the same `Shelf` with `rows`, which packs the jackets into as many
rows as the width holds, one plank per row, and shows each book's position where there is one.
Search and the filters decide which books stand on it; a click opens the drawer, which carries
the metadata, edit and delete. The grid of jackets (`BookCard`) is gone, not kept beside it, and
`SpineShelf` stays the sheet's showpiece for the single row it was drawn for. Read ADR-0029
(which supersedes ADR-0028) before bringing a second layout back.

| Component | File | Main props |
| --- | --- | --- |
| `Wordmark` | `components/Wordmark.tsx` | `size` |
| `SidebarNav` | `components/SidebarNav.tsx` | `current`, `book`, `onNav` |
| `AvatarButton` | `components/AvatarButton.tsx` | `name` |
| `SegmentedTabs` | `components/SegmentedTabs.tsx` | `tabs`, `value`, `onChange` |
| `SearchField` | `components/SearchField.tsx` | `placeholder`, `value`, `defaultValue`, `onChange` |
| `FilterChips` | `components/FilterChips.tsx` | `items`, `value`, `onChange` |
| `ThemeToggle` | `components/ThemeToggle.tsx` | `className` |
| `BookCover` | `components/BookCover.tsx` | `book`, `coverSrc` (the file's own jacket), `coverSrcSet` + `coverSizes` (the same jacket on a size ladder, for the width the caller draws — ADR-0053), `progress` (the reading rail, painted above the jacket), `interactive`, `onClick` |
| `CoverArt` | `components/CoverArt.tsx` | `book` (the generated jacket; no reading state) |
| `Shelf` | `components/Shelf.tsx` | `title`, `books` (each may carry `coverSrc` and `coverSrcSet`; the shelf supplies `sizes`), `onOpen`, `progress`, `action` + `onAction`, `rows` (wrap into rows, one plank each) |
| `SpineShelf` | `components/SpineShelf.tsx` | `books`, `onOpen`, `initialId` |
| `ProgressBar` | `components/Progress.tsx` | `value` (0–1) |
| `ProgressRing` | `components/Progress.tsx` | `value`, `size`, `strokeWidth` |
| `ContinueReadingCard` | `components/ContinueReadingCard.tsx` | `book`, `onOpen` |
| `FileBadge` | `components/FileBadge.tsx` | `format`, `size` |
| `Dropzone` | `components/Dropzone.tsx` | `onFiles` (each `DroppedFile` carries the `File`), `forceDragging` |
| `UploadRow` | `components/UploadRow.tsx` | `name`, `format`, `progress`, `state`, `onCancel` |
| `BookPage` | `components/BookPage.tsx` | `book`, `number` |
| `ReaderToolbar` | `components/ReaderToolbar.tsx` | `page`, `pages`, `counter`, `unit`, `canPrev`, `canNext`, `onPrev`, `onNext`, `onDecrease`, `onIncrease`, `bookmarked`, `onBookmark`, `onDownload` |
| `TableOfContents` | `components/TableOfContents.tsx` | `chapters`, `currentId`, `onSelect`, `collapsible`, `title` |
| `ReaderSettings` | `components/ReaderSettings.tsx` | `value` (`pageSwipe`: `steady`/`sensitive`), `onChange`, `presets`, `variant` (`text`/`pdf`) |
| `AnnotationsPanel` | `components/AnnotationsPanel.tsx` | `annotations`, `filter`, `onFilter`, `onJump`, `onEdit`, `onDelete`, `emptyDescription` |
| `AnnotationCard` | `components/AnnotationsPanel.tsx` | `annotation` (`pending` marks one made on this device and not yet in the library: it carries a badge, offers no Edit and reduces Delete to dropping the queue entry), `onJump`, `onEdit`, `onDelete` |
| `PreviewSheet` | `components/PreviewSheet.tsx` | `book`, `compact`, `onClose`, `onExpand`, `keyboard` |
| `PreviewModal` | `components/PreviewModal.tsx` | `book`, `onClose` |
| `Button` | `components/Button.tsx` | `variant`, `icon` |
| `IconButton` | `components/Button.tsx` | `label`, `variant`, `size` |
| `Toast` | `components/Toast.tsx` | `message`, `tone`, `actionLabel`, `onAction`, `onUndo`, `onDismiss` |
| `ToastProvider` / `useToast` / `ToastStack` | `components/ToastProvider.tsx` | `max`, `duration`; `toast({ message, tone, duration, action })` |
| `Spinner` | `components/Spinner.tsx` | `size` (`sm`, `md`), `label` |
| `EmptyState` | `components/EmptyState.tsx` | `icon`, `title`, `description`, `action`, `onUpload`, `showUpload`, `compact` |
| `Badge` | `components/Badge.tsx` | `tone`, `size`, `dot`, `icon` |
| `Kbd` | `components/Kbd.tsx` | `children` |
| `Divider` | `components/Divider.tsx` | `label`, `orientation` |
| `Card` | `components/Card.tsx` | `eyebrow`, `title`, `actions`, `footer` |
| `Collapsible` | `components/Accordion.tsx` | `trigger`, `open`, `defaultOpen`, `onOpenChange` |
| `Accordion` | `components/Accordion.tsx` | `items`, `type`, `value`, `defaultValue`, `onValueChange` |
| `Alert` | `components/Alert.tsx` | `tone`, `title`, `action`, `onDismiss` |
| `Tooltip` | `components/Tooltip.tsx` | `label`, `side` |
| `Skeleton` | `components/Skeleton.tsx` | `variant` (`line`, `block`, `circle`, `cover`) |
| `TextField` | `components/TextField.tsx` | `label`, `hint`, `error`, `icon`, `trailing` |
| `Textarea` | `components/Textarea.tsx` | `label`, `hint`, `maxLength` |
| `Select` | `components/Select.tsx` | `label`, `options` |
| `Slider` | `components/Slider.tsx` | `label`, `value`, `onChange`, `min`, `max`, `step`, `formatValue` |
| `RangeSlider` | `components/Slider.tsx` | `label`, `value` tuple, `onChange`, `min`, `max`, `step`, `formatValue` |
| `Switch` | `components/Switch.tsx` | `label`, `description`, `checked`, `onChange` |
| `Checkbox` | `components/Checkbox.tsx` | `label`, `description`, `checked`, `onChange` |
| `RadioGroup` | `components/RadioGroup.tsx` | `label`, `options`, `value`, `onChange` |
| `DropdownMenu` | `components/DropdownMenu.tsx` | `label`, `trigger`, `items`, `align` |
| `Dialog` | `components/Dialog.tsx` | `open`, `title`, `description`, `onClose`, `footer` |
| `Popover` | `components/Popover.tsx` | `trigger`, `label`, `placement`, `open`, `onOpenChange`, `modal` |
| `ConfirmDialog` | `components/ConfirmDialog.tsx` | `open`, `title`, `description`, `confirmLabel`, `tone`, `onConfirm`, `onClose` |
| `Drawer` | `components/Drawer.tsx` | `open`, `title`, `description`, `side`, `onClose`, `footer` |
| `LoginScreen` | `components/LoginScreen.tsx` | `onSubmit({ username, password })`, `pending`, `error`, `footer` |

Sheet composition: `catalog/Specimen.tsx` (frame) and `catalog/Specimens.tsx` (stateful demos).
The generic kit demos live in `catalog/GenericSpecimens.tsx`.

## What is simulated

- `lib/books.ts` holds the 12 sample books and the six cover tones.
- Upload is **simulated in the sheet**: `Dropzone` accepts `.epub`, `.pdf` and `.azw3`, but progress is
  generated in the catalog with a timer. The application's upload is real and parses the file
  server-side.
- The preview is **simulated**: pages with text bars. No `pdf.js` or `epub.js`.
- For real covers: replace the contents of `CoverArt` with `<img src={book.cover} />` keeping
  the `aspect-cover` and the box `ring`.

## Structure

```
index.html                application entry, served at /
desktop/                  the desktop shell's own screen: first run, and nothing else
desktop/index.html        built by vite.desktop.config.ts into dist-desktop/, loaded from app://
desktop/ConnectScreen.tsx the address prompt: probe, warning, connect
desktop/lib/bridge.ts     window.libraryDesktop: the three calls the preload exposes
electron/
  main.ts                 boot: one instance, the address, the three IPC channels
  config.ts               the address rules: http(s), origin root, desktop.json, LIBRARY_URL
  probe.ts                GET /api/health before an address may open a window
  windows.ts              the two windows: navigation, window-open, permissions, downloads
  policy.ts               allows(), the external handoff, the download name and its (n)
  appProtocol.ts          app://library/: the setup document, its MIME and its CSP header
  assets.ts               app:// path → file under dist-desktop/, traversal refused
  state.ts                window.json: the rectangle; the zoom stays in memory
  menu.ts                 reload, reload from server, zoom, full screen, change server, quit
  preload.ts              contextBridge → window.libraryDesktop, the setup window only
  assets/icon.png         the 512 px icon electron-builder draws the Linux sizes from
  assets/icon.icns        the macOS icon set, up to 1024 px (icon.ico likewise for Windows)
electron-builder.yml      deb + AppImage, dmg and NSIS installer, appId dev.library.desktop, into dist-packages/
tsconfig.electron.json    the shell's own tsc project: ES2023, node types
components/
  index.html              sheet entry, served at /components
src/
  App.tsx                 component sheet (sticky index + sections + theme toggle)
  components/             48 reusable components
  catalog/                Specimen, Section, SpecimenGrid and stateful demos
    sections.ts           the registry: sections and specimens, read by App and by e2e
    Specimens.tsx         demos for the book components
    GenericSpecimens.tsx  demos for Primitives, Inputs and Overlays
  lib/
    books.ts              mock + cover tones
    palette.json          the five brand colors (shared with tailwind.config.js)
    theme.tsx             ThemeProvider, useTheme
    useControllableState.ts  controlled/uncontrolled state for Popover, Accordion…
    usePersistentState.ts    localStorage-backed useState (reader settings demo)
    useFocusTrap.ts       trapped focus, Esc and `[data-autofocus]` for overlays
    cn.ts
app/
  App.tsx                 session gate: splash, LoginScreen or the library
  screens/LibraryScreen.tsx  continue-reading rail, shelf rows, search, filters, import, edit, delete
  components/             BookDrawer, EditBookDialog, UploadDialog
  lib/api.ts              typed fetch for auth + catalogue, XHR upload with progress
  lib/session.tsx         SessionProvider / useSession (cookie is the source of truth)
  lib/useLibrary.ts       the catalogue page, appended on demand, patched locally after edits
  lib/covers.ts           tone/motif derived from a book's identity, plus its real position
  lib/format.ts           bytes, dates
server/
  index.ts                bootstrap: config + SQLite + Fastify, graceful shutdown
  app.ts                  the Fastify instance (cookies, gzip, hooks, error shape)
  site.ts                 the built client: cache policy, `.mjs` types, `/components` (ADR-0049)
  db.ts                   schema migrations, WAL + a full fsync per commit, foreign keys
  auth/                   password (scrypt), sessions, throttle, guard, routes
  catalogue/              repository (SQL), storage (hash paths), routes, input cleaning
  import/                 zip, xml, epub, pdf, azw3 readers + format detection
  scripts/create-user.ts  create or rotate the single credential
  test/fixtures.ts        real EPUB/PDF/AZW3 bytes built for the suite
  auth.test.ts            node:test suite over fastify.inject
  books.test.ts           catalogue suite: upload, dedup, edit, cover, delete
  site.test.ts            the app shell, the sheet, `.mjs` types, the 404 that is not the shell
  pages.test.ts           the paged shelf: cursor walk, search, filters, the measured cost
  create-user.test.ts     CLI prompts, short passwords, rotation and --reset
shared/
  auth.ts                 wire types imported by app/ and server/
  books.ts                catalogue wire types, the genre set, the finished fraction
  search.ts               the one folding rule the client filter and the SQL search share
  desktop.ts              the shell's wire types and IPC channel names, shared with its screen
e2e/
  env.ts                  the smoke suite's ports, credential and throwaway directory
  seed.ts                 wipes .tmp/smoke and writes the owner credential
  app.spec.ts             sign in, import, read EPUB and PDF, remember the position
  sheet.spec.ts           the sheet from its registry: every specimen, one overlay's keyboard, dark
  desktop.ts              the shell end to end: a throwaway library, the real API, the bundled app
playwright.config.ts      two real servers, one Chromium project, trace on failure
vite.desktop.config.ts    the shell's screen only, so the deployment's dist/ gains no page
public/
  vendor/foliate-js/      pinned engine + patched pdf.js, served as static ES modules
mobile/
  app.config.js           version from the root package.json, derived versionCode, and the
                          core-library-desugaring mod prebuild would otherwise drop (ADR-0065)
  app.json                Expo base config: SDK levels, plugins, the R8 keeps (ADR-0067)
  screens/                Setup, Login, Library, Book, Reader host, Settings
  reader/                 the Readium reader: pure rules (readerLogic.ts), route, screen
  lib/offline/            SQLite store, files, queues and flush (ADR-0065)
  theme/tokens.ts         generated by scripts/make-mobile-tokens.mjs (npm run tokens:mobile)
  assets/                 launcher icons generated by scripts/make-mobile-icons.mjs
Dockerfile                one target: api (Node + SQLite + the built client)
docker-compose.yml        the deployment: api, the library-data volume, the `library` network
perf/
  fixtures.ts             the books the load tests import, built by server/test/fixtures.ts
  load.mjs                request shapes, latency percentiles, one JSON line per run
  import.mjs              seeds the catalogue through POST /api/books
  upload.mjs              concurrent 30 MB imports, deleted again afterwards
  browser.mjs             the real client against the container (MIME, ranges)
  cpu-cost.sh             CPU per request, read from the container's own cgroup
  run-phase.sh            recreate the stack under limits, then run scenarios
scripts/
  docker-smoke.sh         what the deployment promises, checked over HTTP against the containers
  check-tokens.mjs        guard against off-scale type, motion, layers and colors
  make-icons.mjs          draws the desktop icons from palette.json, no dependency
  make-mobile-tokens.mjs  generates mobile/theme/tokens.ts from palette, index.css, tailwind.config.js
  make-mobile-icons.mjs   draws the Android launcher icons from palette.json (npm run icons:mobile)
  android/release.mjs     signed APK + AAB into dist-packages/ (npm run android:release)
  android/sign.mjs        injects the env-fed release signing config into the generated build.gradle
  check-links.mjs         guard against relative links in Markdown pointing at nothing
  electron-build.mjs      bundles electron/ into dist-electron/ (main + preload, CJS)
  desktop-dev.mjs         the shell's dev loop: vite + api + bundle + window, one command
docs/
  ARCHITECTURE.md         product, constraints, planned stack, data model, known gaps
  DECISIONS.md            append-only ADRs, each with its evidence
  CONVENTIONS.md          the component contract, API shape, accessibility checklist
.github/
  workflows/ci.yml        path-scoped checks: build when code changed, links when docs changed
  workflows/release.yml   on a v*.*.* tag: version guard, then desktop packaging legs plus the signed Android job, one SHA256SUMS, GitHub Release
  PULL_REQUEST_TEMPLATE.md
AGENTS.md                 the entry point for coding agents
```

## Continuous integration

Each job only runs when it has something to say. `changes` diffs the branch
against its base and decides; `build`, `smoke`, `desktop`, `mobile`, `docker` and `docs` are
guarded by that decision.

| Job | Runs when | Does |
| --- | --- | --- |
| `build` | `src/`, `app/`, `server/`, `shared/`, `public/`, `components/`, `scripts/`, `index.html`, `tailwind.config.js`, `postcss.config.js`, `tsconfig*.json`, `vite.config.ts`, `package.json`, `package-lock.json` or a workflow changed | `npm ci` → token guard → client types → server types → server tests → `vite build`, one step per invariant |
| `smoke` | the same as `build` | Chromium via `npx playwright install --with-deps` (cached on the lockfile) → `npm run test:smoke`: the real API, Vite and the engine open a generated EPUB and a generated PDF, and the sheet at `/components` renders every specimen its registry lists, traps a dialog's keyboard and swaps the theme variables. Traces are uploaded when it fails |
| `docs` | any `*.md` changed | `node scripts/check-links.mjs`, dependency-free, a few seconds |
| `desktop` | `electron/`, `shared/desktop.ts`, `electron-builder.yml`, `desktop/`, `src/`, `tailwind.config.js`, `vite.desktop.config.ts`, `tsconfig*.json`, `package*.json` or a workflow changed | the Chromium system libraries and Xvfb → `npm ci` → `npm run desktop:assets` → shell types (`tsc -p tsconfig.electron.json`) → `tsx --test electron/*.test.ts` (the address, probe, policy and asset tables) → `npm run desktop:bundle` → `vite build` → `xvfb-run npm run desktop:smoke`, which opens a window and reads its title back with `xwininfo`. Nothing is packaged here: `release.yml` builds the `deb`, AppImage, `dmg` and NSIS installer when a `v*.*.*` tag is pushed |
| `mobile` | `mobile/`, `scripts/make-mobile-tokens.mjs`, `scripts/make-mobile-icons.mjs`, `scripts/check-tokens.mjs`, `package*.json` or a workflow changed | JDK 17 → `npm ci` (root and `mobile/`) → token guard → `typecheck:mobile` → `test:mobile` → `expo prebuild` → `./gradlew assembleDebug`. The debug APK is uploaded as a 7-day artifact. A native link failure never reaches `tsc`, so the build is compiled for real (ADR-0065) |

The workflow itself has no `paths:` filter on purpose. A workflow that does not run cannot report
its required check, and a PR waiting on a check that will never appear is stuck forever — so the
filtering happens inside the jobs instead. Rationale in `docs/DECISIONS.md` (ADR-0016).

Run it locally before pushing:

```bash
npm run build                # the same guards as the build job
npm run test:smoke           # the smoke job (npx playwright install chromium once)
npm run typecheck:mobile     # the mobile job, minus the Gradle build
npm run test:mobile          # the mobile job's suite
node scripts/check-links.mjs # the docs job
```

## Working on Abookado

`main` is protected: no direct pushes, one branch per change, one pull request, squash merge.
The full rules — branch naming, commit format, what a PR body must contain — live in
[`AGENTS.md`](./AGENTS.md#branch-and-pull-request-workflow-mandatory), because they bind agents
first; humans follow the same ones.

```bash
git switch main && git pull
git switch -c feat/shelf-filters
git commit -m "feat(shelf): filter by reading state"
gh pr create --fill
gh pr merge --squash --delete-branch
```

## License

MIT — see [`LICENSE`](./LICENSE). Copyright (c) 2026 Andrey Villegas.
