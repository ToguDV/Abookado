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
| **Design system** — 48 specimens, light and dark, token-guarded | built | `src/`, documented below |
| **Application** — Node/TS + SQLite server, real reader | auth, catalogue, reader and memory live; the web client is online-only and is the desktop shell's renderer | `app/` + `server/`, shape in [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) |
| **Android app** — Expo (prebuild) + the native Readium engine | shelf, EPUB/PDF reader, per-book offline and sync live | `mobile/` |

The component sheet is the project's visual contract: it runs as a catalogue of isolated
specimens, not a mounted app. Upload and reading are **simulated on purpose** there — see
[What is simulated](#what-is-simulated). The real reader is `app/screens/ReaderScreen.tsx` on top
of the vendored `foliate-js` engine (`public/vendor/foliate-js/`, pinned by SHA); the
measurements and the reasoning are in [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md), the choice
in [ADR-0007](./docs/adr/ADR-0007-foliate-js-as-the-reading-engine.md) and the vendoring in
[ADR-0021](./docs/adr/ADR-0021-the-engine-is-vendored-under-public.md). The sheet is React 19 +
TypeScript + Vite + Tailwind 3, with light and dark themes.

### Where to read next

| Document | For |
| --- | --- |
| [`AGENTS.md`](./AGENTS.md) | coding agents: invariants, branch workflow, definition of done |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | product, VPS constraints, stack, data model, gaps |
| [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md) | running it: the compose stack, backups, the proxy, releases |
| [`docs/API.md`](./docs/API.md) | the wire contract: routes, headers, status codes |
| [`docs/DECISIONS.md`](./docs/DECISIONS.md) | the ADR index — one file per decision under `docs/adr/`, why, with the evidence |
| [`docs/CONVENTIONS.md`](./docs/CONVENTIONS.md) | the component contract and accessibility checklist |
| [`docs/BACKLOG.md`](./docs/BACKLOG.md) | what is left, ordered by return |
| [`docs/audits/`](./docs/audits/) | dated maintenance audits: what was found, the evidence, and the test that now guards it |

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
```

`Ctrl+C` in that terminal stops both; `npm run dev:stop` is for the loop that outlived its
terminal — a `tsx watch` still holding `:8787`, or a Vite whose port is taken.
The **app** (`/`) is the library; the **sheet** lives at `/components`, so the visual contract
stays browsable without being the product. Credentials and sessions live in `data/library.db`
(git-ignored); rotate the password with `npm run auth:create --reset`, which revokes every open
session.

Production runs the API with `NODE_ENV=production npm run start` behind a reverse proxy, with
`COOKIE_SECURE=true` and `TRUST_PROXY=true` once HTTPS is in front — the compose stack, the
backups and the proxy recipe are in [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md).

### Docker

The container and volume, the backups, the reverse proxy, the upgrade path, the measured numbers
and the release flow are [`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md).

### The library screen

The root screen (`/`) after sign-in: a **Continue reading** shelf of the books that are still open,
most recently read first, then every book as a jacket on packed shelves — rows that fit the width,
one plank each, filled by a diacritic-insensitive search plus format and `needsReview` filters —
and an import dialog that uploads one file at a time with real progress. Clicking a book opens a
drawer with its metadata and subjects; from there you can read it, edit title/authors/subjects,
put your own image on the jacket (or take it back off and let the file's cover return), or delete
it (with a confirmation, no trash).

### The reader

Opening a book puts `?book=<id>` in the URL and replaces the library with the reader. A PDF is
opened by byte ranges from the authenticated route, so the first page paints without waiting for
the whole file; EPUB and AZW3 are streamed whole with byte progress (an EPUB's zip directory sits at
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
reflowed EPUB and inside a PDF's text layer. The annotations drawer lists bookmarks, highlights and
notes, jumps to them and edits/deletes them (ADR-0034); the list arrives in pages of 200 and the
client walks them, so a book with a thousand notes is bounded answers rather than one (ADR-0047).
A CFI is never reused across books (ADR-0010, ADR-0022).

The Android reader writes positions in a second dialect, so the phone and the laptop still share
one shelf on the same book; the rules are one place, [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)
§ *The reader*, with ADR-0066, ADR-0083, ADR-0086, ADR-0089 and ADR-0090.

### The Android app

`mobile/` is a native Android client: Expo SDK 58 with `expo prebuild` (the generated `android/`
project is gitignored and rebuilt, never committed), React Native, and the Readium engine
(`react-native-readium` 5.3.0 on Readium Kotlin 3.3.0 with pdfium; ADR-0065); no EAS.

Connect once: address and port in the two fields the setup screen asks for (the port is optional —
a bare host answers on 8787, a written `http://` keeps 80 — ADR-0069, ADR-0070), and the screen
asks `/api/health` before anything is stored (ADR-0071). Sign in with username and password, and
the server mints a per-device bearer token (`POST /api/auth/device`) kept in the platform secure
store: a fixed 90-day life (`DEVICE_TOKEN_DAYS`, no sliding), listed and revoked from another
device (`GET`/`DELETE /api/auth/devices[/:id]`), all revoked when the credential rotates, and the
web's `httpOnly` cookie untouched (ADR-0065).

Reading is Readium's navigator: native selection with Moss, Sage, Sand, Opal and Note as
decorations, TOC jumps, and size, line height and light/sepia/dark persisted on the device
(`expo-sqlite/kv-store`). A highlight or note made in the desktop reader is painted here too: the
chapter its CFI names and its excerpt are the anchor (ADR-0090). Progress debounces 900 ms, flushes
on background and unmount, and opening writes nothing (ADR-0072). A PDF is **read-only** — Android's
PDF navigator exposes no selection —
under the standing notice *PDFs are read-only on Android. Highlights and notes live in the desktop
app*, with bookmarks in both formats; AZW3's route answers *AZW3 can only be read on the desktop
app* (ADR-0066).

Offline is Android-only and per book. Saving a book downloads its bytes to the document directory;
an unsaved open lands in the cache directory instead. Catalogue, positions and annotations are
local SQLite rows (`library.db`), and offline writes queue there: progress by capture time (newest
wins), annotation creates before deletes, a `409` superseded create dropped, a `404` delete treated
as done, a `401` stopping the flush; queues replay on reconnect, on foreground and every 30 s while
work remains. **Sign out** forgets the token but keeps the store; **Change server** resets it,
because the rows belong to the server that served them.

```bash
npm ci --prefix mobile && npm --prefix mobile run prebuild   # android/ is generated, gitignored
npm run typecheck:mobile && npm run test:mobile
(cd mobile/android && ./gradlew assembleDebug)   # compile-only: the local native proof, as CI does
npm run tokens:mobile && npm run icons:mobile    # regenerate the tokens and launcher icons
```

Locally the app is compiled, never run in an emulator (ADR-0068): install the APK on a physical
device. A build for that device without cutting a release is the *Android channel* workflow — the
same signing key and recipe, an Actions artifact instead of a Release — `gh workflow run nightly.yml
--ref <branch>` (ADR-0094, and the keystore rules in `docs/DEPLOYMENT.md`).

### Desktop app

The same library in its own window: an Electron app (`electron/`) that opens the server you already
run, so the shelf, the reader, your progress and your notes stay the server's — the window is a
client, not a copy (ADR-0050, ADR-0051).

```bash
npm run desktop:dev     # vite + api + the window, one command (hot reload)
npm run desktop:check   # shell types, then the address, probe, policy and asset tests
npm run desktop:smoke   # the bundled app against a real server (headless under xvfb-run; LIBRARY_SMOKE_HEADED=1 for a real window)
npm run desktop:bundle  # esbuild: dist-electron/main.cjs and preload.cjs
npm run desktop:assets  # only the first-run screen, into dist-desktop/
npm run desktop:build   # deb + AppImage in dist-packages/ (on Linux; :mac and :win build the dmg and NSIS installer on their own OS)
```

The first run asks for one address and its port — two fields, because the port is the part a
deployment owns (ADR-0069) — and saves it as `desktop.json` in `~/.config/Library` — the app's own
profile, which is also where Chromium keeps the session cookie; `LIBRARY_URL` overrides the
address for a run and is never written back. `desktop:dev` waits for the API and points the window
at Vite; closing the window stops the whole tree. With `DEV_LOGIN=owner:password` in `.env` the dev
server injects the credential into the served HTML (never into a build) and skips the sign-in form
(see `.env.example`). The `electron` package is a launcher, not a binary: its ~100 MB runtime
arrives from `node node_modules/electron/install.js` on first use (`desktop:dev`, and CI before the
smoke). What the window will and will not do — the navigation and
download policy, the menu, and why the library window gets no preload — is in
[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) § *Desktop shell*; why it is shaped that way is
ADR-0050, and why it is Electron is ADR-0051.

Releases are one `vX.Y.Z` tag and three OS runners; the `.deb`, AppImage, `.dmg`, `.exe`, `.apk`
and `.aab` are attached to one GitHub Release with one `SHA256SUMS` — see
[`docs/DEPLOYMENT.md`](./docs/DEPLOYMENT.md#releasing).

## Themes

- `ThemeToggle` (sun / moon) lives in the header and also shows up as a specimen in `Frame`.
- The theme is applied with the `dark` class on `<html>`; colors come from CSS variables
  declared in `src/index.css` (`:root` and `.dark`).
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

In the interface the accent deepens to `#4F5D43` for AA contrast in light mode, and rises to Jet
Stream in dark mode.

## Typography

The whole scale lives in `tailwind.config.js` (`theme.fontSize`, `letterSpacing` and
`lineHeight`). Components carry no `text-[9px]` or `tracking-[0.18em]`: they use the token.
Tailwind's default ramp is disabled, so `text-xs` / `text-sm` / `text-base` do not exist.
`src/index.css` holds the theme variables, the container-query helpers, the disclosure grid,
the native range track/thumb (pseudo-elements cannot be a static class) and the reading-theme
preview colors; everything expressible as a class lives in `tailwind.config.js`.

**12px is the floor.** Nothing in the interface renders smaller: the fluid cover/page sizes carry
a `clamp()` minimum of 12px.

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
- `max-w-drawer` (320px), `max-w-popover` (288px), `max-w-sheet` (1240px) and `max-w-panel` (560px).
- `animate-spin` (900 ms linear) for `Spinner`; `animate-slide-start` / `animate-slide-end` for
  `Drawer` (`animate-rise` and `animate-fade` already existed).
- "Object" colors, fixed in both themes: `cover-paper`, `cover-edge`, `cover-accent`,
  `tint-ink`, `vanilla-ink`, `vanilla-ink-dark`.
- `shadow-soft/lift/book` plus details `tab/knob/key/page/page-dark/gutter/spine-line/shelf-top/shelf/plank`.
- `aspect-paper` (1 / 1.414) and `aspect-cover` (2 / 3).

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
the generic kit, with no dependency on the book domain; 09 (`Access`) is the composed screen the
app mounts first, `LoginScreen`. `ToastProvider` wraps the whole sheet in `App.tsx`, so
`useToast()` must be used inside it; an overlay control can request initial focus with
`data-autofocus` (used by `ConfirmDialog` to start on Cancel).

**The library screen mounts one shelf in two forms**: `Shelf` in its single row for **Continue
reading**, and the same `Shelf` with `rows` for **All books**. The grid of jackets (`BookCard`) is
gone, not kept beside it, and `SpineShelf` stays the sheet's showpiece for the single row it was
drawn for. Read ADR-0029 (which supersedes ADR-0028) before bringing a second layout back.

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

## Structure

```
index.html                application entry, served at /
components/index.html     sheet entry, served at /components
src/                      the sheet: App.tsx, components/, catalog/ (sections.ts is the registry
                          App and e2e read), lib/ (books.ts, palette.json, theme.tsx, the hooks, cn)
app/                      the web client: App.tsx, screens/, components/, lib/ (api, session,
                          useLibrary, covers, format, pdfCover, reader/)
server/                   Fastify API: index.ts, app.ts, site.ts, db.ts, auth/, catalogue/,
                          import/, reader/, scripts/create-user.ts, its node:test suites
shared/                   wire types: auth.ts, books.ts, search.ts, reader.ts, desktop.ts, serverAddress.ts
public/vendor/foliate-js/ pinned engine + patched pdf.js, served as static ES modules
desktop/                  the shell's own screen: index.html, ConnectScreen.tsx, lib/bridge.ts
electron/
  main.ts config.ts probe.ts windows.ts policy.ts appProtocol.ts assets.ts state.ts menu.ts
  preload.ts              boot, the address, the two windows and every policy they obey, the menu
  assets/                 icon.png / icon.icns / icon.ico, redrawn by scripts/make-icons.mjs
electron-builder.yml      deb + AppImage, dmg and NSIS installer, appId dev.library.desktop
tsconfig.electron.json    the shell's own tsc project: ES2023, node types
mobile/                   the Android client (Expo prebuild + Readium); android/ is generated
  app.config.js app.json  version + derived versionCode, SDK levels, plugins, the R8 keeps
  patches/                why no patch-package patch is needed; the desugaring fixes
  screens/ reader/ lib/ test/ theme/tokens.ts assets/
e2e/                      env.ts, seed.ts, app.spec.ts, sheet.spec.ts, covers.spec.ts, desktop.ts
perf/                     fixtures.ts, load.mjs, import.mjs, upload.mjs, browser.mjs, cpu-cost.sh, run-phase.sh
scripts/                  check-tokens, check-links, check-docs, make-icons, make-mobile-tokens,
                          make-mobile-icons, electron-build, desktop-dev, desktop-smoke,
                          dev-stop, docker-smoke, android/release.mjs, android/sign.mjs
playwright.config.ts      two real servers, one Chromium project, trace on failure
vite.desktop.config.ts    the shell's screen only, so the deployment's dist/ gains no page
Dockerfile / docker-compose.yml  one container: api (Node + SQLite + the built client), the
                          library-data volume, the `library` network
docs/
  ARCHITECTURE.md         product, constraints, stack, data model, known gaps
  DEPLOYMENT.md           the compose stack, backups, proxy, measured behaviour, releases
  API.md                  the wire contract: auth, catalogue, reading memory, storage, metadata
  DECISIONS.md            the append-only ADR index; one file per decision under docs/adr/
  CONVENTIONS.md          the component contract, API shape, accessibility checklist
  BACKLOG.md              what is left, ordered by return
  adr/                    ADR-####-<slug>.md, one file per decision
.github/
  workflows/ci.yml        path-scoped checks: build when code changed, links when docs changed
  workflows/nightly.yml   schedule or dispatch: the signed Android APK as a 14-day artifact, for the phone, with no release
  workflows/release.yml   on a v*.*.* tag: version guard, then desktop packaging legs plus the signed Android job, one SHA256SUMS, GitHub Release
  PULL_REQUEST_TEMPLATE.md
AGENTS.md                 the entry point for coding agents
```

## Continuous integration

Each job runs only when it has something to say: `changes` diffs the branch against its base, and
`build`, `smoke`, `docs`, `desktop`, `mobile` and `docker` are guarded by that decision.

| Job | Runs when | Does |
| --- | --- | --- |
| `build` | `src/`, `app/`, `server/`, `shared/`, `public/`, `e2e/`, `components/`, `scripts/`, `index.html`, `tailwind.config.js`, `postcss.config.js`, `tsconfig*.json`, `playwright.config.ts`, `vite.config.ts`, `package.json`, `package-lock.json` or a workflow changed | `npm ci` → token guard → client types → server types → e2e types → server tests → `vite build`, one step per invariant |
| `smoke` | the same as `build` | Chromium via `npx playwright install --with-deps` (cached on the lockfile) → `npm run test:smoke`: the real API, Vite and the engine open a generated EPUB and a generated PDF, and the sheet at `/components` renders every specimen its registry lists, traps a dialog's keyboard and swaps the theme variables. Traces are uploaded when it fails |
| `docs` | any `*.md` changed, or `package.json`, `src/catalog/sections.ts` or `scripts/check-docs.mjs` changed | `node scripts/check-links.mjs`, then `npm run check:docs`: the ADR index over `docs/adr/`, each row's title, date and status read against its own file, every `ADR-####` citation, the specimen, section and component counts read from the registry and the `README.md` table, the budgets, the documented commands and the facts that must have one home. Both are dependency-free, a few seconds |
| `desktop` | `electron/`, `shared/desktop.ts`, `electron-builder.yml`, `desktop/`, `src/`, `tailwind.config.js`, `vite.desktop.config.ts`, `tsconfig*.json`, `package*.json` or a workflow changed | the Chromium system libraries and Xvfb → `npm ci` → `npm run desktop:assets` → shell types (`tsc -p tsconfig.electron.json`) → `tsx --test electron/*.test.ts` (the address, probe, policy and asset tables) → `npm run desktop:bundle` → `vite build` → `xvfb-run npm run desktop:smoke`, which opens a window and reads its title back with `xwininfo`. Nothing is packaged here: `release.yml` builds the `deb`, AppImage, `dmg` and NSIS installer when a `v*.*.*` tag is pushed |
| `mobile` | `mobile/`, `scripts/make-mobile-tokens.mjs`, `scripts/make-mobile-icons.mjs`, `scripts/check-tokens.mjs`, `package*.json` or a workflow changed | JDK 17 → `npm ci` (root and `mobile/`) → token guard → `typecheck:mobile` → `test:mobile` → `expo prebuild` → `./gradlew assembleDebug`. The debug APK is uploaded as a 7-day artifact. A native link failure never reaches `tsc`, so the build is compiled for real (ADR-0065) |
| `docker` | anything the image or the smoke depends on — the `docker` pattern in `ci.yml` | `docker compose build` and up, the throwaway credential, then `scripts/docker-smoke.sh` against the container |

The workflow has no `paths:` filter on purpose: a check that never runs cannot report, so the
filtering happens inside the jobs instead (ADR-0016). Every gate but `docker` is a command in
[`AGENTS.md`](./AGENTS.md#commands), so the pass can be run by hand before pushing.

## Working on Abookado

`main` is protected: no direct pushes, one branch per change, one pull request, squash merge. The
full rules — branch naming, commit format, what a PR body must contain — are in
[`AGENTS.md`](./AGENTS.md#branch-and-pull-request-workflow-mandatory); they bind agents first, and
humans follow the same ones.

## License

MIT — see [`LICENSE`](./LICENSE). Copyright (c) 2026 Andrey Villegas.
