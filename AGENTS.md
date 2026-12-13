# AGENTS.md

Guidance for coding agents working in this repository. Read this first, then follow the
pointers — do not duplicate what lives in `docs/`, and do not trust this file over the code.

## What this repository is

Three things share this repo, and confusing them is the most common mistake:

1. **A component sheet** (`src/`) — a virtual library UI (EPUB/PDF) built as ~48 isolated
   specimens across 8 sections. This is real, working, and the source of truth for the visual
   system. It is **not** the application: there is no router, no API, no persistence beyond
   `localStorage` for demo state.
2. **The application** (`app/` + `server/` + `shared/`) — a single-user personal library
   (EPUB, PDF, AZW3) for a cheap VPS (2 GB RAM, 1 core). Fastify, SQLite, scrypt, an `httpOnly`
   session cookie, streamed uploads with metadata import, content-addressed files, the library
   screen, and the reader (EPUB, PDF, AZW3 over the vendored `foliate-js`) with progress and
   annotations. This client is **online-only**: it is the renderer the desktop shell's window
   loads from the server (ADR-0050, ADR-0064). There is no service worker, no manifest and no
   web offline queue; do not bring them back.
3. **The Android app** (`mobile/`) — a separate native client (Expo prebuild + Readium) against
   the same server, with per-device bearer tokens and the only offline reading in the product:
   a local SQLite store, saved book files and queued writes (ADR-0065). Two devices on one book
   converge by capture time (ADR-0040); what an offline open and a cross-engine annotation can
   still not show is in `docs/ARCHITECTURE.md`.

Upload and in-app reading are **simulated on purpose** in the sheet (timer-driven progress,
hard-coded pages). Do not wire `pdf.js`, `epub.js` or a real parser into `src/` — the reading
engine decision is recorded in `docs/DECISIONS.md` (ADR-0007), validated with a throwaway prototype
that is no longer in the repository (ADR-0015).

## Branch and pull request workflow (mandatory)

**Never work on `main`.** It is protected: direct pushes are rejected, and `main` only moves by
squash-merged pull requests. One branch per requested change, one PR, one squash commit.

If you are already on `main` with edits, move them instead of committing:

```bash
git switch -c <type>/<slug>    # uncommitted changes come along
```

### 1. Branch

```bash
git switch main && git pull
git switch -c <type>/<slug>
```

| Type | Use |
| --- | --- |
| `feat` | a capability the user asked for |
| `fix` | corrects wrong behaviour |
| `docs` | `README`, `AGENTS.md`, `docs/*` |
| `ci` | workflows, scripts that only CI runs |
| `refactor` | same behaviour, different structure |
| `style` | visual system: tokens, variants, spacing |
| `test` | tests and fixtures |
| `chore` | tooling, deps, housekeeping |

Slug is lowercase, hyphenated, three to five words: `feat/shelf-filters`, `docs/readme-refresh`.
Several unrelated requests means several branches — never a mixed PR.

### 2. Commit

Conventional format, imperative mood, lowercase, no trailing period:

```
<type>(<scope>): <summary>
```

`feat(reader): persist the CFI on page change` · `fix(dialog): restore focus to the opener` ·
`docs(agents): require a branch per change`. Scope is the component, area or doc file stem.
A body is for the reason, not a restatement of the diff. A decision change needs an ADR in the
same branch.

### 3. Pull request

```bash
git push -u origin HEAD
gh pr create --fill
```

The body follows `.github/PULL_REQUEST_TEMPLATE.md`: **what** changes, **why** (the problem, not
the patch), **how to verify**. "It builds" is not verification.

### 4. Merge

Wait for CI. Every job that ran must be green — `build` and `smoke` when code changed, `docs` when
Markdown changed. Then:

```bash
gh pr merge --squash --delete-branch
```

Squash only: `main` keeps one commit per feature, and history stays readable. Never force-push a
branch someone else may have pulled; never merge with red, pending or missing checks.

### 5. Never

- commit or push to `main`, even for a one-line typo, even with `--no-verify`
- open a PR that mixes a feature with an unrelated refactor or a formatting sweep
- enable admin bypass, relax branch protection, or delete a required check to get a PR through
- leave a stale branch after merging

## Commands

```bash
npm install
npm run auth:create    # create/rotate the credential (prompts, typed blind)
npm run dev            # app + sheet :5173 and API :8787 together, /api proxied
npm run dev:web        # only the Vite server
npm run dev:server     # only the API, watch mode
npm run dev:stop       # kill whatever the dev loop left behind (-- --dry-run to only look)
npm run start          # API only (NODE_ENV=production on the VPS)
npm run test           # server suite, node:test + fastify.inject
npm run test:smoke     # browser suite, Playwright against the real app and API
npm run typecheck      # tsc for src/ + app/, server/ + shared/, e2e/, and the desktop shell
npm run typecheck:mobile # tsc for mobile/ alone (not part of `typecheck`)
npm run test:mobile   # the Android client's suite, plain Node — no device, no emulator
npm run tokens:mobile # regenerate mobile/theme/tokens.ts from palette.json + index.css + tailwind.config.js
npm run icons:mobile  # redraws mobile/assets/ launcher icons from the palette (committed output)
npm ci --prefix mobile # install the Android client's own dependencies
npm --prefix mobile run prebuild # generate mobile/android/ (gitignored, rebuilt; never commit it)
# (cd mobile/android && ./gradlew assembleDebug) # compile-only native link proof, same step as CI
npm run android:release # signed APK + AAB into dist-packages/ (env-fed keystore; release.yml runs it)
npm run build          # check:tokens && typecheck && vite build
npm run check:tokens   # token guard; also runs as part of build
npm run icons          # redraws the desktop icons (electron/assets/) from the palette (committed output)
npm run desktop:assets # the shell's first-run screen, into dist-desktop/ (not in dist/)
npm run desktop:bundle # esbuild: electron/ → dist-electron/main.cjs + preload.cjs
npm run desktop:dev    # vite + api + the window in one command (hot reload); closing
                       # the window, Ctrl+C or a closed terminal (SIGHUP) stops all three
npm run desktop:build  # deb + AppImage into dist-packages/ on Linux (`desktop:build:mac` / `:win` build the dmg / NSIS installer on their own OS)
npm run desktop:check  # tsc -p tsconfig.electron.json && tsx --test electron/*.test.ts
npm run desktop:smoke  # the bundled app against a real API, headless under xvfb-run when available
                       # (LIBRARY_SMOKE_HEADED=1 puts its window on your display on purpose; skips with neither)
# `DEV_LOGIN=user:password` in `.env` skips the sign-in form in dev only: the
# dev server injects it into the served HTML, never into a build (vite.config.ts)
```

`npm run build` fails on purpose if hand-written type, motion, layer or colour values creep back
into components. The guard scans `src/`, `app/`, `desktop/`, `mobile/`, `index.html` and
`components/index.html` (in `mobile/` it bans hex, `text-[`, `[NNpx]`, `shadow-[` and numeric
`fontSize`).
Never bypass the guard by relaxing the script — add a token instead.

## Hard invariants

Violating any of these is a review reject, not a style preference.

- **No default Tailwind ramp.** `text-xs`, `text-sm`, `text-base`… do not exist. Use the semantic
  scale: `text-eyebrow` (the most used), `text-caption`, `text-meta`, `text-body`, `text-title-sm`,
  `text-lead`, `text-title`, `text-subtitle`, `text-headline`, `text-display`, `text-hero`.
- **12 px is the floor.** Nothing in the interface renders smaller.
- **No arbitrary values.** No `text-[13px]`, `tracking-[0.18em]`, `z-[60]`, `shadow-[…]`, inline
  hex. `npm run check:tokens` enforces this.
- **Colours come from CSS variables** declared in `src/index.css` (`:root` / `.dark`). `dark:` is
  reserved for tints of small surfaces (badges, search field, active navigation).
- **`src/lib/palette.json` is the only source of the five brand colours.** It is imported by
  `tailwind.config.js`, `App.tsx`, `Wordmark` and `lib/books.ts`. Never retype a hex.
- **Covers and spines keep their colour in both themes.** They are objects, not surfaces.
- **Every overlay renders in a portal**, `z-overlay` for modals, `z-popover` for anchored panes,
  and uses `useFocusTrap` (Escape, focus restore, `[data-autofocus]`).
- **No external images, no gradients.** Covers are generated from the palette.
- **A specimen is covered by `e2e/sheet.spec.ts`.** Register it in `src/catalog/sections.ts` and the
  suite asserts it renders with a non-empty stage; skip the registry and CI fails.
- **Reuse the sheet before you compose.** `app/` is assembled from `src/components/`; it never
  re-implements a piece the sheet already ships. A missing prop, slot or variant is an edit to
  that component plus its specimen — not a second component beside it.
- **Mobile tokens are generated, never typed.** `mobile/theme/tokens.ts` comes from
  `scripts/make-mobile-tokens.mjs` (palette + `src/index.css` + `tailwind.config.js`); regenerate
  with `npm run tokens:mobile`, never edit the output by hand. Mobile screens use `StyleSheet`
  and `useTheme` — no NativeWind, no CSS-in-JS runtime — and the 12 px floor and the token guard
  apply there too. The display face is the system serif; Fraunces does not travel in the APK.

## Where things live

| Path | What it holds |
| --- | --- |
| `src/components/` | the components (several files export two, e.g. `Button` + `IconButton`) |
| `src/catalog/Specimen.tsx` | `Specimen`, `Section`, `SpecimenGrid` — the frame |
| `src/catalog/Specimens.tsx` | stateful demos for the book-domain components |
| `src/catalog/GenericSpecimens.tsx` | demos for Primitives, Inputs, Overlays |
| `index.html` | the application entry, served at `/` (ADR-0027) |
| `components/index.html` | the sheet entry, served at `/components` (ADR-0027) |
| `src/catalog/sections.ts` | the sheet's registry: sections and specimens, read by `App.tsx` and by `e2e/sheet.spec.ts` |
| `src/App.tsx` | the sheet: renders the registry as index and specimens |
| `src/lib/` | `theme.tsx`, `books.ts`, `palette.json`, `cn`, `useControllableState`, `useFocusTrap`, `usePersistentState` |
| `app/lib/ids.ts` | `mintId()` — the v4 UUID an annotation is created with (ADR-0037) |
| `src/index.css` | theme variables, container-query helpers, disclosure grid, native range track |
| `tailwind.config.js` | the entire type scale, tracking, leading, durations, z-index, shadows |
| `app/` | the application client: session gate, library shelves, import, edit, delete, reader. Online-only — it is the desktop window's renderer (ADR-0064); no worker, no offline queue |
| `app/screens/ReaderScreen.tsx` | the real reader: engine lifecycle, TOC, settings, toolbar |
| `app/lib/reader/` | the engine shim (`foliate.ts`), the PDF range loader (`range.ts`), settings → CSS; `app/lib/pdfCover.ts` paints a PDF's page one as its cover |
| `public/vendor/foliate-js/` | pinned engine + patched pdf.js, served as static ES modules. `public/` holds nothing else: no worker, no manifest, no icons (ADR-0064) |
| `mobile/` | the Android client: Expo prebuild + Readium. `android/` is generated and gitignored |
| `mobile/app.config.js` | version from the root `package.json`, derived `versionCode`, and the local core-library-desugaring mod `expo-build-properties` 58.0.12 cannot declare (ADR-0065) |
| `mobile/app.json` | the static Expo base: SDK levels (compile 37 / target 36 / min 24), plugins, the R8 keeps for Readium (ADR-0067) |
| `mobile/theme/tokens.ts` | generated by `scripts/make-mobile-tokens.mjs` from `src/lib/palette.json`, `src/index.css` and `tailwind.config.js`; never hand-edit |
| `mobile/lib/offline/` | `store.ts` (SQLite `library.db` + book files; the durable pairs), `queue.ts` (the pure flush rules), `sync.ts` (the replay, wired to a `QueueStore` port so a fake pins the pass), `prune.ts` (the catalogue delete's statements, in batches a fake transaction can count), `provider.tsx` (`OfflineProvider` / `useOffline`) |
| `mobile/reader/` | `readerLogic.ts` (the pure Readium decisions), `ReaderRoute.tsx` (the AZW3 desktop-only answer), `ReaderScreen.tsx` |
| `scripts/make-mobile-tokens.mjs` | the mobile token generator (`npm run tokens:mobile`) |
| `scripts/make-mobile-icons.mjs` | the Android launcher icons from the palette (`npm run icons:mobile`, committed output) |
| `scripts/android/` | `release.mjs` (prebuild → sign → signed APK + AAB into `dist-packages/`) and `sign.mjs` (the env-fed signing transform for the generated `build.gradle`) |
| `server/` | Fastify API, SQLite schema, auth (scrypt, sessions, throttle, `device.ts` bearer tokens), credential CLI; it also serves the built client (ADR-0049) |
| `server/auth/device.ts` | per-device bearer tokens: mint (hash only stored), find, list, revoke. Fixed TTL from `DEVICE_TOKEN_DAYS`; `upsertOwner` revokes every token (ADR-0065) |
| `server/site.ts` | the built client: the one cache table, `/components` redirect, MIME for `.mjs`; a deployment fact, not a component |
| `server/catalogue/` | book repository (SQL), content-addressed storage, HTTP routes, the cover ladder (`rendition.ts`, ADR-0053) |
| `server/reader/` | progress and annotation repository + HTTP routes |
| `shared/reader.ts` | progress/annotation wire types imported by both runtimes, including `dialect` (`'cfi'` default, `'locator'`) on progress and annotations (ADR-0066) |
| `server/import/` | ZIP/XML/EPUB, PDF and AZW3 metadata readers + format detection; `cover.ts` caps a jacket at 1200 px on the way in (ADR-0052) and renders it at a ladder's width on the way out (ADR-0053) |
| `server/test/fixtures.ts` | generated EPUB/PDF/AZW3 bytes the suite imports for real, plus reader-shaped files the engine can open |
| `e2e/` | the browser smoke suite: `env.ts` (ports, credential, `.tmp/smoke`), `seed.ts`, `app.spec.ts`, `sheet.spec.ts`; `covers.spec.ts` + `cover-fixtures.ts` hold the jacket-quality matrix (ADR-0052, ADR-0053), `desktop-covers.ts` runs it inside the shell |
| `playwright.config.ts` | the suite's two real servers, one Chromium project, trace on failure (ADR-0030) |
| `e2e/desktop.ts` | the shell end to end: throwaway library, real API, the bundled app, one window |
| `desktop/` | the shell's own screen — the address prompt. Built by `vite.desktop.config.ts` into `dist-desktop/`, packed inside the app; the deployment's `dist/` must not gain it |
| `electron/` | the shell process: `main.ts` (boot, single instance, the three IPC channels), `config.ts` (the address rules + `desktop.json`), `probe.ts` (`/api/health`), `windows.ts` (the two windows, navigation, permissions, downloads), `policy.ts` (the pure rules they obey), `appProtocol.ts` + `assets.ts` (`app://library/`, its CSP and MIME), `menu.ts`, `state.ts` (the rectangle), `preload.ts` (the bridge the setup window alone gets — ADR-0051) |
| `electron-builder.yml` | deb + AppImage, dmg, NSIS installer into `dist-packages/`, appId `dev.library.desktop`, the icon set (`icon.png`/`.icns`/`.ico`) redrawn by `scripts/make-icons.mjs` |
| `shared/desktop.ts` | the shell's wire types and IPC channel names, compiled by the shell and by its screen (no DOM, no node) |
| `shared/auth.ts` | wire types imported by both `app/` and `server/` |
| `scripts/check-tokens.mjs` | the token guard; scans `mobile/` as well as the web targets |

`app/` components are compositions of `src/components/` — they are not specimens. A new visual
primitive belongs in `src/` with the five registration steps; a screen-specific arrangement
belongs in `app/`. Mobile screens are neither: `mobile/` is a separate client on generated
tokens, its screens are not specimens and are never registered in `src/catalog/sections.ts`
(`docs/CONVENTIONS.md` § 7).

## When a component is missing something

Before writing any markup in `app/`, read the component table in `README.md` and the sheet: the
piece you need usually exists. If it does not fit, the order is fixed and no step is skipped.

1. **Extend it.** A missing prop, slot, variant or state goes into the existing component, with
   its specimen (`docs/CONVENTIONS.md` § 5). This is the answer nine times out of ten — `Shelf`
   needs a real cover, so teach `Shelf`; do not draw a second shelf.
2. **Compose it.** If the gap is an arrangement rather than a control, build it in `app/` out of
   the components that already exist. `app/components/BookDrawer.tsx` arranges `Drawer`,
   `BookCover`, `FileBadge` and `Badge`; it is not a rival `BookCover`.
3. **Create one — after asking.** Only when 1 and 2 are genuinely impossible. Say what is
   missing, why the existing component cannot carry it, and what the new component costs; then
   wait for the answer. Never invent a parallel implementation and never fork a specimen.

The failure this rule exists to prevent: `LibraryScreen` shipped its own grid while `Shelf`,
`SpineShelf`, `BookCover` and `CoverArt` sat unused in the sheet (ADR-0025). The grid is gone:
the browser is the sheet's `Shelf` extended with rows rather than copied, and `SpineShelf` went
back to the single-row showpiece it is (ADR-0029). A component that is
in the catalogue and not in the app is either waiting for its screen or a decision nobody wrote
down — and "we did not look" is not a decision.

## Adding a component

A component is not done until all five steps are in:

1. `src/components/<Name>.tsx`
2. a specimen in `src/catalog/GenericSpecimens.tsx` or `src/catalog/Specimens.tsx`
3. an entry in `src/catalog/sections.ts` (`[id, Name]` — the id is the anchor, and the
   registry is what the sheet renders and the smoke suite checks)
4. the `<Specimen>` in the matching section of `App.tsx`
5. a row in the component table in `README.md`, plus its main props

## Reader integration facts (measured, not assumed)

- Engine: `foliate-js`, MIT, plain ES modules, no types, no releases or tags — pinned by commit
  SHA `78914aef` under `public/vendor/foliate-js/`. `VENDORED.md` records the source, the patch and
  the update procedure; ADR-0021 records the decision.
- **The vendored engine carries four code patches**, all commented inline and listed in
  `VENDORED.md`: `pdf.js` resolves its assets from a static base and keeps the trailing slash
  (otherwise the dev server answers 500, then a MIME error, then a worker 404 — ADR-0015);
  `fixed-layout.js` hands each page document a painter; `pdf.js` clears the text layer before
  rebuilding it (ADR-0034); `paginator.js` leaves a selection-handle drag alone — no scroll or
  snap under the finger, and a selection change under a held finger never turns the page
  (ADR-0060) — defaults to a steadier page swipe behind the `page-swipe` attribute
  (ADR-0059), and settles a swipe's lift with a slide behind the `animated` attribute
  the app sets, across section edges too (ADR-0063). Drop the painter and
  text-layer patches and a PDF highlight silently never paints — nothing throws, the draw is
  simply skipped; drop the paginator patch and dragging a handle at the top of a page jumps
  back a page or a section.
- **There is no service worker.** The PWA was retired (ADR-0064): `public/sw.js`, the manifest
  and `public/icons/` are gone, the web client registers nothing and keeps no offline queue.
  Offline reading is Android's (`mobile/lib/offline/`). Do not reintroduce a worker or a web
  offline store without a new ADR superseding ADR-0064.
- **Load it as a module `<script>`, not `import()`.** Vite appends `?import` to dynamic imports
  and a file in `public/` answers that with a 500. `app/lib/reader/foliate.ts` appends the script
  and waits for `customElements.whenDefined('foliate-view')`.
- **Positions and annotations are keyed by book id, never by format or list index.** A CFI is
  only meaningful inside its own book; reusing one across books throws
  `setEnd: parameter 1 is not of type 'Node'`.
- **EPUB and PDF share one reader surface.** `folio-view` (paginator) renders both; PDF content
  is a canvas plus a text layer, so typography overrides do not apply to PDF — only zoom.
- **A phone announces a selection without a mouse event.** A mouse drag ends in `mouseup`; a long
  press leaves the word selected and reports it through `selectionchange` on the frame's document
  alone, which is why the palette listens to both. The touch is tracked from
  `pointerdown`/`touchstart` and the read is debounced, so a handle dragged across a paragraph
  lands once; a touch does not take the menu's focus, because the finger may still be on a
  selection handle.
- **Positions:** EPUB stores the range CFI from `relocate`; PDF/fixed-layout stores the base page
  CFI. Annotations are the other way round: a highlight or a note stores the range it was selected
  from in either format, and only a bookmark stores the page (ADR-0034). **A book opens at the
  library's row, and opening writes nothing**: both readers read the saved position first, and a
  programmatic resume (or the engine's opening relocate) is not a capture the owner made. The
  first write is a real move (ADR-0072); on the phone that rule is `openingVerdict`, which
  recognises a resume landing by the place it landed on rather than by a key and never writes the
  report that arms the open (ADR-0085).
- **Two position dialects share one shelf.** `progress` and `annot` carry `dialect` (`'cfi'`
  default, `'locator'`; migration 15): the web writes CFIs, Android writes Readium locators as
  JSON in the `cfi` column. Neither client interprets the other's string as a position: the web
  reopens a locator progress in the chapter its href names, placed by the locator's own
  `progression` (ADR-0086), and the phone opens a CFI progress in the chapter its `section` names
  or its `href` matches, placed inside it by `chapterFraction` — the fraction of the chapter's own
  resource, the only page scale both engines compute the same way. The whole-book `fraction`
  names the chapter at best: the two engines weigh a book differently and by a given chapter the
  drift can be wider than the chapter itself (ADR-0084). For annotations each reads what it can —
  a locator is listed and
  **painted on the web** by finding its selected text in its section and deriving a CFI in memory
  (`app/lib/reader/locator.ts`), and a CFI is **placed on the phone** by the spine item its
  `/6/N` step names, jumping to the passage by searching for its excerpt in that chapter
  (`mobile/reader/readerLogic.ts`), still unpainted — and **no card says which device made a
  note** (ADR-0083). What is stored stays one dialect per row, so convergence rides on
  `fraction`/`section`, capture time and the excerpt, not on the position string (ADR-0066,
  ADR-0072). A position also carries `href`, the resource of the chapter it sits in, written in
  each client's own form and matched as a resource because the serial `section` is a derived
  ordinal (ADR-0087), and `chapterFraction`, the place inside that chapter — foliate's
  fraction-in-section, Readium's `locations.progression` — which is what puts the other device on
  the page instead of at the chapter's start (ADR-0089).
- **Android reads through Readium, natively.** `react-native-readium` 5.3.0 (Readium Kotlin
  3.3.0 + pdfium, Nitro modules) behind `mobile/reader/`; `mobile/android/` is `expo prebuild`
  output — gitignored, regenerated, never hand-edited or committed. EPUB selection is native
  (Moss/Sage/Sand/Opal/Note), highlights are decorations, settings persist in
  `expo-sqlite/kv-store`, progress debounces 900 ms and flushes on background/unmount. On open it
  **reads `GET /api/books/:id/progress` and adopts the newer capture** unless an unsent queued
  write is newer; opening never writes, so it cannot replace the desktop's later position with
  the book's start (ADR-0072).
- **Android PDFs are read-only; AZW3 is desktop-only.** The Android PDF navigator exposes no
  selection, so the reader shows the standing *PDFs are read-only on Android* notice and offers
  bookmarks only; `ReaderRoute` answers AZW3 with *AZW3 can only be read on the desktop app*.
  Neither is a placeholder to quietly wire up — see gaps 5 and 7 in `docs/ARCHITECTURE.md`.
- **The R8 keeps are load-bearing.** Without `-keep class com.reactnativereadium.** { *; }` and
  `-keep class org.readium.** { *; }` (`mobile/app.json`), R8 strips classes Readium instantiates
  by reflection and the signed release crashes entering the reader
  (`NoSuchMethodException` in `ReaderViewModel(Publication, Locator)`). Debug never reproduces
  it. Do not remove or narrow them without proving a signed release build (ADR-0067).
- **Writes:** progress is debounced 900 ms and flushed on close, `pagehide` and
  `visibilitychange` with `keepalive` — one debounced write at a time, which a keepalive flush may
  overlap. The client stamps each capture in `updatedAt`; the server stores it in
  `progress.captured_at` and refuses a write captured before the stored one (`200` with
  `applied: false`), while `updated_at` stays the server's clock. No capture time means plain
  last-write-wins (ADR-0023). The stored capture travels back as `capturedAt`, which is what lets
  a phone compare its own row with the library's on open (ADR-0072).
- **An annotation's id is the client's.** It is a v4 UUID minted by the reader
  (`app/lib/ids.ts` on the web, `mobile/lib/ids.ts` on Android), stored verbatim as `annot.id`,
  and `POST` is an idempotent insert: a replayed flush answers `200` with the stored row, or
  `409` once the id is a tombstone, and never makes a second one (ADR-0037, ADR-0040). The web
  reader posts straight to the API (it is online-only); the phone queues creates it cannot send
  yet in SQLite and replays them on reconnect, foreground and a 30 s timer.
- **A delete is a tombstone, ordered by the same capture time.** `annot.deleted_at` keeps the row
  and stamps when the removal was captured, so a queued create replayed afterwards answers `409`
  instead of resurrecting it; only a create captured later revives the id. On Android the removal
  queues beside the creates (`queue_delete`) and the visible list subtracts it until the flush
  lands — creates flush before deletes, so a create and a delete of one id both queued end absent
  (ADR-0040).
- **A PDF's cover is its first page, painted in the client.** `app/lib/pdfCover.ts` loads the
  vendored `pdf.js` (not `view.js`) as a module script, reads page one over the same `openPdfRange`
  source the reader uses, and uploads a 640 px JPEG through `PUT /api/books/:id/cover`. The server
  renders nothing: a PDF still imports with `cover: null` (ADR-0045). Importing one with no cover
  paints it in the background, silent on failure; `EditBookDialog`'s **Use page 1** is the same
  path on demand. A page whose sampled luminance is flat is refused, so a blank page never hides
  the generated jacket. The paint names the `coverVersion` it was decided against, so a slot the
  owner filled while page one was rendering answers `409` and their image stays (ADR-0080).
- **A cover is stored at the size it is drawn at.** Both write paths — the import's extracted cover
  and the owner's image — go through `server/import/cover.ts`: past 1200 px on the longest edge it
  is scaled down, flattened onto paper and re-encoded JPEG; inside the cap the bytes are kept
  untouched. Without it a 2100×2756 jacket is point-sampled by a Chromium without a usable GPU — the
  whole texture dissolves into speckle and the title steps into blocks (ADR-0052).
- **A cover is *served* at the size it is drawn at, and drawn to be read.** The shelf packs jackets
  176–212 px tall, so a 2/3 jacket is 117–141 CSS px wide (the drawer draws 128, the edit form 80);
  `GET /api/books/:id/cover?w=` renders it at one of `COVER_WIDTHS` (`shared/books.ts`, 128/192/320/
  448), memoised in `server/catalogue/rendition.ts`, with an `ETag` per width, and the client builds
  `srcSet` from that ladder plus `sizes` from the box. Without `w` the stored file is served
  untouched. A box that draws a jacket must tell `BookCover` how wide it is: `srcSet` against the
  viewport is the 1200 px file again. ADR-0053.
- **A cover page is a valid page.** Real EPUBs open on an image with zero text; never use
  "has text" as the success signal.
- **A PDF opens by byte ranges; an EPUB is a full download.** `app/lib/reader/range.ts` is a
  file-shaped source that answers foliate's `PDFDataRangeTransport` from authenticated `Range`
  requests in 64 KiB blocks; an EPUB's zip directory sits at the end of the file, so it stays
  whole. The source must keep an `arrayBuffer()` method: `view.open` uses it to tell a file from a
  finished book, and without it `open` throws on `sections` (ADR-0033).

## Scope boundaries

Do not, unless explicitly asked:

- add a real EPUB/PDF parser to `src/` (the sheet stays simulated)
- change the type scale, palette or shadow set without adding a token and updating the README tables
- introduce a state library, a router or a CSS-in-JS runtime (state is local, `cn()` joins classes)
- add `dark:` variants outside the small-surface tints
- attach reader listeners after `await view.open()` — you miss the first section's events
- import `public/vendor/foliate-js/*` through Vite; it is a public asset loaded with a script tag
- reintroduce a service worker, a manifest or any offline queue into the web client (`app/` +
  `src/`): the PWA was retired on purpose and the web client is the desktop window's online-only
  renderer (ADR-0064). Offline belongs to `mobile/`
- commit `mobile/android/` or edit it by hand: it is `expo prebuild` output, regenerated by CI
  and by `npm --prefix mobile run prebuild`; a change that must survive prebuild belongs in
  `mobile/app.config.js` (the desugaring mod) or `mobile/app.json`, not in generated Gradle
- run a device emulator (Android emulator/AVD or similar) on the developer's PC — for a test, a
  build or a manual pass: locally the Android client is verified by `typecheck:mobile`, the
  plain-Node suite and a compile-only `assembleDebug`, and run only on a physical device. The
  ban is local: an emulator on GitHub's runners is still allowed (ADR-0068)
- put the Android keystore, its passwords or a decoded copy in the repo, in an artifact or in a
  committed file: it lives outside the repo (`~/.config/abookado`) and reaches CI only as the
  `ANDROID_*` secrets `scripts/android/release.mjs` reads (ADR-0067)
- remove or narrow the R8 `extraProguardRules` keeps for `com.reactnativereadium.**` /
  `org.readium.**` without building a signed release and opening the reader in it — debug
  cannot prove the negative (ADR-0067)
- re-vendor the engine without re-applying the `pdf.js` patch, deleting `*.map`, and updating
  `public/vendor/foliate-js/VENDORED.md`
- give the desktop shell's **library window** a preload, `nodeIntegration`, `sandbox: false`
  or a granted permission: it loads the owner's server, so any one of those hands that page the
  shell's IPC (ADR-0050, ADR-0051). The three channels are answered for the setup window's
  `webContents` only, and the shell's own state is the address; a second setting in it is a
  decision, not a prop

## Definition of done

`npm run build` green (which means `check:tokens` and all four typechecks are green), `npm test`
green when `server/` changed, `npm run test:smoke` green when `app/`, `shared/` or the reader
changed, `npm run typecheck:mobile` and `npm run test:mobile` green when `mobile/` (or a script
that generates it) changed, plus `prebuild` + `assembleDebug` green when native code or
`mobile/app.json` changed — compile-only, locally and in CI alike; no emulator runs on either
side of that step today, and locally none ever does (ADR-0068) — and a signed release build
(`npm run android:release`) actually opened, on a physical device or by an emulator on a GitHub
runner, not just `assembleDebug`, when signing, ProGuard/R8 or native reader code changed: the
release-only crash in ADR-0067 is invisible to every other check, and a local emulator opening
never counts as the opening (ADR-0068), `npm run desktop:check` green when `electron/` or `shared/desktop.ts` changed (and
`npm run desktop:assets` still builds when `desktop/` or a component it uses changed; packaging is
`release.yml`'s job on a `v*.*.*` tag, from the merged commit; PR CI builds the two bundles and
smokes the window, never packaging), the component appears as a specimen
with its states, light and dark both correct, keyboard reachable, the README table updated, and no
new arbitrary values.

## Doc map

| File | Audience | Holds |
| --- | --- | --- |
| `README.md` | humans | getting started, tokens, typography, palette, component table |
| `docs/ARCHITECTURE.md` | both | product, constraints, planned stack, data flow, measured facts |
| `docs/DECISIONS.md` | both | append-only ADRs: why, with evidence |
| `docs/CONVENTIONS.md` | both | the component contract, accessibility, registry checklist |
| `docs/BACKLOG.md` | both | what is left, ordered by return; cites the gaps by number |

One fact, one file. If something here drifts from the code, fix the file — do not add a second
copy elsewhere.
