# AGENTS.md

Guidance for coding agents working in this repository. Read this first, then follow the
pointers — do not duplicate what lives in `docs/`, and do not trust this file over the code.

## What this repository is

Three things share this repo, and confusing them is the most common mistake:

1. **A component sheet** (`src/`) — a virtual library UI (EPUB/PDF) built as 48 isolated
   specimens across 9 sections. This is real, working, and the source of truth for the visual
   system. It is **not** the application: there is no router, no API, no persistence beyond
   `localStorage` for demo state.
2. **The application** (`app/` + `server/` + `shared/`) — a single-user personal library
   (EPUB, PDF, AZW3) for a cheap VPS (2 GB RAM, 1 core): Fastify, SQLite, an `httpOnly` session
   cookie, the library screen and the reader, detailed in `docs/ARCHITECTURE.md`. This client is
   **online-only**: it is the renderer the desktop shell's window loads from the server (ADR-0050,
   ADR-0064). There is no service worker, no manifest and no web offline queue; do not bring them
   back.
3. **The Android app** (`mobile/`) — a separate native client (Expo prebuild + Readium) against
   the same server, with per-device bearer tokens and the only offline reading in the product:
   a local SQLite store, saved book files and queued writes (ADR-0065). Two devices on one book
   converge by capture time (ADR-0040); what an offline open and a cross-engine annotation can
   still not show is in `docs/ARCHITECTURE.md`.

Upload and in-app reading are **simulated on purpose** in the sheet (timer-driven progress,
hard-coded pages). Do not wire `pdf.js`, `epub.js` or a real parser into `src/` — the reading
engine decision is ADR-0007, validated with a throwaway prototype that is no longer in the
repository (ADR-0015).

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
npm run gc             # list the books/ and covers/ files nothing points at (-- --delete removes)
npm run covers:cap     # scale the jackets already stored to the 1200 px cap (--dry-run / --force)
npm run preview        # serve the built dist/ locally (vite preview)
npm run test           # server suite, node:test + fastify.inject
npm run test:smoke     # browser suite, Playwright against the real app and API
npm run smoke:seed     # wipe .tmp/smoke and write the owner credential, before the API starts
npm run typecheck      # tsc for src/ + app/, server/ + shared/, e2e/, and the desktop shell
npm run typecheck:mobile # tsc for mobile/ alone (not part of `typecheck`)
npm run test:mobile   # the Android client's suite, plain Node — no device, no emulator
npm run tokens:mobile # regenerate mobile/theme/tokens.ts from palette.json + index.css + tailwind.config.js
npm run tokens:mobile:check # fail when the committed mobile/theme/tokens.ts has drifted
npm run icons:mobile  # redraws mobile/assets/ launcher icons from the palette (committed output)
npm ci --prefix mobile # install the Android client's own dependencies
npm --prefix mobile run prebuild # generate mobile/android/ (gitignored, rebuilt; never commit it)
# (cd mobile/android && ./gradlew assembleDebug) # compile-only native link proof, same step as CI
npm run android:release # signed APK + AAB into dist-packages/ (env-fed keystore; release.yml runs it)
npm run build          # check:tokens && typecheck && vite build
npm run build:server   # esbuild server/ + shared/ into build/server/ — what the container runs
npm run check:tokens   # token guard; also runs as part of build
npm run check:docs     # docs guard: ADR index, counts, budgets, documented commands (CI docs job)
npm run icons          # redraws the desktop icons (electron/assets/) from the palette (committed output)
npm run desktop:assets # the shell's first-run screen, into dist-desktop/ (not in dist/)
npm run desktop:bundle # esbuild: electron/ → dist-electron/main.cjs + preload.cjs
npm run desktop:dev    # vite + api + the window in one command (hot reload); closing
                       # the window, Ctrl+C or a closed terminal (SIGHUP) stops all three
npm run desktop:build  # deb + AppImage into dist-packages/ on Linux (`desktop:build:mac` and
                       # `desktop:build:win` build the dmg and the NSIS installer on their own OS)
npm run desktop:check  # tsc -p tsconfig.electron.json && tsx --test electron/*.test.ts
npm run desktop:smoke  # the bundled app against a real API, headless under xvfb-run when available
                       # (LIBRARY_SMOKE_HEADED=1 puts its window on your display on purpose; skips with neither)
npm run desktop:covers # the jacket-quality matrix inside the shell, headless the same way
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

The paths an agent must not guess wrong; the repo map is README § Structure.

| Path | What it holds |
| --- | --- |
| `src/components/` | the components (several files export two, e.g. `Button` + `IconButton`) |
| `src/catalog/sections.ts` | the sheet's registry: sections and specimens, read by `App.tsx` and by `e2e/sheet.spec.ts` |
| `app/screens/ReaderScreen.tsx` | the real reader: engine lifecycle, TOC, settings, toolbar |
| `app/lib/reader/` | the engine shim (`foliate.ts`), the PDF range loader (`range.ts`), locator placement (`locator.ts`), settings → CSS |
| `public/vendor/foliate-js/` | the pinned engine + patched pdf.js, served as static ES modules; `public/` holds nothing else (ADR-0064) |
| `mobile/lib/offline/` | the Android store, queue, sync and prune behind `useOffline` (ADR-0065) |
| `mobile/reader/` | `readerLogic.ts` (the pure Readium decisions), `ReaderRoute.tsx` (the AZW3 desktop-only answer), `ReaderScreen.tsx` |
| `server/{catalogue,reader,import,auth}/` | book repository + cover ladder, progress/annotations, format readers, scrypt + sessions + device tokens |
| `shared/` | wire types both runtimes import: `auth.ts`, `books.ts`, `reader.ts`, `search.ts`, `desktop.ts`, `serverAddress.ts` |
| `electron/` | the shell process: boot, the address rules, the two windows and their policy, the preload |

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

## Reader invariants

`docs/ARCHITECTURE.md` § The reader, § Client and § Android app hold the behaviour and the
measurements; these are the rules an agent breaks by not knowing them.

- **Load the engine as a module `<script>`, never `import()`.** Vite appends `?import` to a dynamic
  import and a file in `public/` answers that with a 500; `app/lib/reader/foliate.ts` appends the
  script and waits for `customElements.whenDefined('foliate-view')` (ADR-0021).
- **Four patches ride in the vendored tree** and a re-vendor re-applies all four: `pdf.js` resolves
  its assets from a static base (without it the dev server answers 500, then a MIME error, then a
  worker 404 — ADR-0015), `fixed-layout.js` hands each page document a painter and `pdf.js` clears
  its text layer before rebuilding it (ADR-0034), and `paginator.js` leaves a selection-handle
  drag alone, swipes steadily and settles a lift with a slide (ADR-0059, ADR-0060, ADR-0063). Drop
  the painter or the text-layer patch and a PDF highlight silently never paints — nothing throws;
  drop the paginator patch and a handle drag at the top of a page jumps back a page or a section.
  The re-vendor procedure is `public/vendor/foliate-js/VENDORED.md`.
- **Positions and annotations are keyed by book id**, never by format or list index. A CFI means
  nothing outside its own book; reusing one across books throws
  `setEnd: parameter 1 is not of type 'Node'`.
- **A book opens at the library's row, and opening writes nothing.** Both readers read the saved
  position first, and a programmatic resume (or the engine's opening relocate) is not a capture the
  owner made: the first write is a real move (ADR-0072; on the phone `openingVerdict`, ADR-0085).
- **A drag is not a page turn.** While the phone holds a text selection the engine reports the
  viewport moving under the handle as a new locator; it is neither followed nor captured, and the
  selection is tracked in a ref so a drag renders nothing (ADR-0091).
- **`react-native-readium` is patched, and the patch is load-bearing.** `mobile/patches/` carries
  the selection-scroll guard the reader installs into every page; a `postinstall` applies it, the
  mobile suite reads the script out of the patched source, and a re-install without the patch is a
  red build, not a quiet regression (ADR-0093, `mobile/patches/README.md`).
- **A stored row is one dialect; never interpret one engine's position string as the other's.**
  The dialect, the columns and how a resume crosses engines are `docs/ARCHITECTURE.md` § The reader
  (ADR-0066, ADR-0084, ADR-0086, ADR-0087, ADR-0089).
- **Android's native side is generated and its R8 keeps are load-bearing.** `mobile/android/` is
  `expo prebuild` output — gitignored, regenerated, never hand-edited or committed — and without
  `-keep class com.reactnativereadium.** { *; }` and `-keep class org.readium.** { *; }`
  (`mobile/app.json`) R8 strips the classes Readium instantiates by reflection: the signed release
  crashes entering the reader (`NoSuchMethodException` in `ReaderViewModel(Publication, Locator)`)
  and debug never reproduces it. Do not narrow them without proving a signed release (ADR-0067).
- **Android PDFs are read-only and AZW3 is desktop-only.** The PDF navigator exposes no selection,
  so the reader shows the standing *PDFs are read-only on Android* notice and offers bookmarks
  only; `ReaderRoute` answers AZW3 with *AZW3 can only be read on the desktop app*. Neither is a
  placeholder to quietly wire up — `docs/ARCHITECTURE.md` § Known gaps, gaps 5 and 7.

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
- re-vendor the engine without re-applying all four patches, deleting `*.map`, and updating
  `public/vendor/foliate-js/VENDORED.md`
- give the desktop shell's **library window** a preload, `nodeIntegration`, `sandbox: false`
  or a granted permission: it loads the owner's server, so any one of those hands that page the
  shell's IPC (ADR-0050, ADR-0051). The three channels are answered for the setup window's
  `webContents` only, and the shell's own state is the address; a second setting in it is a
  decision, not a prop

## Definition of done

Every gate that owns the change is green, locally and in CI.

- **Build** — `npm run build`, which is `check:tokens` plus all four typechecks plus `vite build`.
- **Server** — `npm test` when `server/` changed.
- **Browser** — `npm run test:smoke` when any code path changed — the smoke job's `code` filter in
  `ci.yml`; a new specimen is a `src/` change.
- **Android** — `npm run typecheck:mobile` and `npm run test:mobile` when `mobile/` (or a script
  that generates it) changed, plus `prebuild` + `assembleDebug` when native code or
  `mobile/app.json` changed — compile-only, locally and in CI alike; no emulator runs on either
  side of that step today, and locally none ever does (ADR-0068).
- **Signed release** — `npm run android:release` actually opened, on a physical device or a GitHub
  runner's emulator, when signing, ProGuard/R8 or native reader code changed: the release-only crash
  in ADR-0067 is invisible to every other check; a local emulator opening never counts (ADR-0068).
  A branch can be opened on the phone before a tag through the channel workflow (`nightly.yml`), which
  is signed with the same key (ADR-0094).
- **Shell** — `npm run desktop:check` when `electron/` or `shared/desktop.ts` changed, and
  `npm run desktop:assets` still builds when `desktop/` or a component it uses changed; packaging
  is `release.yml`'s job on a `v*.*.*` tag from the merged commit, and PR CI builds the two bundles
  and smokes the window, never packaging.
- **Component** — a specimen with its states, light and dark both correct, keyboard reachable, the
  `README.md` table updated, and no new arbitrary values.

## Doc map

[`README.md`](./README.md#where-to-read-next) — one line per document, with what it holds.

One fact, one file. If something here drifts from the code, fix the file — do not add a second
copy elsewhere.
