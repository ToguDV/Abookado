# Decisions

Append-only. New decisions go at the bottom with the next number; never rewrite an accepted one.
If a decision is reversed, add a new ADR that supersedes it and mark this one `Superseded by
ADR-XXXX`. Each entry carries the evidence that justified it, because the reason is the part that
disappears first.

---

## ADR-0001 — Design tokens instead of arbitrary utilities

**Status** Accepted · 2026-11-29

**Context.** A component sheet with 47 specimens drifts: someone writes `text-[13px]`, someone else
`text-[12.5px]`, and two months later the type scale is fiction.

**Decision.** The whole scale lives in `tailwind.config.js`. Tailwind's default type ramp is
**disabled**, so `text-xs`/`text-sm`/`text-base` literally do not exist. Arbitrary values are
banned by `scripts/check-tokens.mjs`, which runs inside `npm run build`.

**Consequences.** Adding a size means adding a token, which forces a deliberate decision and a
README row. The guard is a plain Node script, not an ESLint plugin, so it also covers `.tsx`
strings and inline styles; the cost is that it is regex-based and can be fooled by dynamic class
names — accept it, the alternative is a lint stack nobody maintains.

---

## ADR-0002 — 12 px is the typographic floor

**Status** Accepted · 2026-11-29

**Context.** Earlier steps (`micro` 6 px, `tiny` 7 px, `label` 8 px) rendered text that was
decoration pretending to be content.

**Decision.** Nothing in the interface renders below 12 px. Those steps were folded into
`eyebrow` and `body`, and the fluid cover/page sizes carry a `clamp()` minimum of 12 px.

**Consequences.** Dense small text uses `eyebrow` (12 px, mono, caps) instead of shrinking.
The one exception is behavioural: below ~72 px of cover width, `CoverArt` drops its lettering
entirely rather than shrinking further.

---

## ADR-0003 — `palette.json` is the single source of the five brand colours

**Status** Accepted · 2026-11-29

**Context.** Five colours were being retyped in `tailwind.config.js`, in covers, in the wordmark
and in mock data. They had already diverged once.

**Decision.** `src/lib/palette.json` holds them. Tailwind, `App.tsx`, `Wordmark` and `lib/books.ts`
import it. Hex values in `.tsx` fail the token guard.

**Consequences.** The UI accent is *derived*, not equal: `#4F5D43` in light mode to clear AA
contrast, Jet Stream in dark. Covers keep the exact palette because they are objects, not surfaces.

---

## ADR-0004 — No external images, no gradients; covers are generated

**Status** Accepted · 2026-11-29

**Context.** A library UI needs book art. Fetching covers means an external dependency, an API key,
a cache and a legal grey area.

**Decision.** Covers are generated from the palette: a type treatment plus one linear motif. No
`<img>` from the network, no gradients anywhere in the interface.

**Consequences.** Zero network cost and perfect light/dark behaviour; the app will need a real
cover path later (`CoverArt` swaps to `<img>` keeping `aspect-cover` and the ring), plus extracted
cover caching on the server.

---

## ADR-0005 — Components are controlled by default

**Status** Accepted · 2026-11-29

**Context.** Half the kit kept its own `useState` for the value, which makes a component unusable
inside a form or a persisted flow.

**Decision.** Internal state only for ephemeral UI (open/closed, focus, hover). `useControllableState`
provides the two modes: pass `value` and it is controlled, omit it and it keeps its own state.

**Consequences.** Two specimens currently violate it (`SearchField`, `UploadRow` demos) and are
expected to be fixed when touched. Every new value-bearing component must accept `value` +
`onChange`.

---

## ADR-0006 — The sheet simulates upload and reading on purpose

**Status** Accepted · 2026-11-29

**Context.** The natural next step after a component sheet is "make it real", which would mean a
parser, a store and a PDF engine inside the catalogue.

**Decision.** Upload progress is a timer; the reader preview is text bars on hard-coded pages; the
library is 12 mock books. Documented as simulated in the README and in `AGENTS.md`.

**Consequences.** `src/` stays a design artefact that renders instantly with no fixtures. The real
pipeline lives in the app; the engine was validated separately in `spike/` instead of polluting
the catalogue.

---

## ADR-0007 — `foliate-js` as the reading engine

**Status** Accepted · 2026-11-29

**Context.** `epub.js` is the obvious default and it is dead: last npm release `0.3.93` in
February 2022, 519 open issues, and both Foliate 3.0 and KDE's Arianna migrated off it. Alternatives
evaluated: `foliate-js`, `@readium/navigator`, `@prose-reader/core`, `@likecoin/epub-ts`.

**Decision.** `foliate-js`, vendored at commit `78914aef`, MIT.

**Consequences.**
- Wins on *one surface for both formats*: its `pdf.js` module plugs pdf.js into the same paginator,
  so EPUB and PDF share the reader UI and one position model. Readium meant two readers and two
  models to reconcile — unacceptable for a one-person project.
- No TypeScript: zero `.d.ts` across 240 files, so we own a shim and keep it out of `tsc`.
- No releases or tags: pin by commit SHA, never by semver range.
- No React: the glue is ours (~200–300 lines for a real reader).
- Small community (1.1k stars) but readable MIT source, so forking is an option.
- Rejected: `epub.js` (abandoned), `@likecoin/epub-ts` (24 stars, one org, inherits the epub.js
  iframe model), `@prose-reader/core` (v47, solo, no React package), `@readium/navigator` (correct
  but heavy conceptual surface for a single user).

---

## ADR-0008 — Reading is client-side; the server only serves bytes

**Status** Accepted · 2026-11-29

**Context.** A 1-core, 2 GB VPS cannot afford server-side pagination, EPUB extraction or thumbnail
generation in the request path.

**Decision.** The browser parses, paginates and renders. The server stores files, keeps SQLite and
answers HTTP.

**Consequences.** Per-book open times are 374–876 ms locally even for 89 MB PDFs. The trade-off is
paid on the wire, not on the CPU: opening fetches the whole file (see ADR-0014). Server-side
extraction was rejected because it also freezes the sanitisation strategy at import time.

---

## ADR-0009 — `vendor/foliate-js/pdf.js` is patched for Vite

**Status** Accepted · 2026-11-29

**Context.** Its line 1 resolved pdf.js assets with ``new URL(`vendor/pdfjs/${path}`, import.meta.url)``.
Vite's `assetImportMetaUrl` plugin turns that dynamic form into an import glob that eagerly imports
every sibling — including `.map` JSON files, which the browser refuses to load as modules. Opening
a PDF returned **500**, then a MIME error, then a worker 404. Three failures, one root cause.

**Decision.** Patch the vendored file: resolve against a static base, and restore the trailing slash
that Vite drops when rewriting the URL. Delete the vendored source maps (7.4 MB of dead weight).
Both patches are commented inline in the file.

**Consequences.** PDF works in dev. A production build still needs `vendor/pdfjs/` reachable as
static assets; that is an open gap, and the reason re-vendoring requires re-running the spike.

---

## ADR-0010 — Positions and annotations are keyed by book id, never by format

**Status** Accepted · 2026-11-29

**Context.** The prototype stored reading position under a key derived from the file format
(`spike:pos:epub`). Opening a second EPUB restored the first book's CFI into it, and `epubcfi.js`
threw `setEnd: parameter 1 is not of type 'Node'` — the reader failed to open at all.

**Decision.** Every position and annotation row carries the book id. Nothing is keyed by format,
file extension, list index or slug.

**Consequences.** A corrupted restore is impossible by construction instead of by careful review.
The same rule applies to cached covers, offline blobs and annotation lookups.

---

## ADR-0011 — Single-user authentication, no registration

**Status** Accepted · 2026-11-29

**Context.** "Sign in with my credentials" for a library of one. A users table, password reset,
email verification and roles would be pure surface area.

**Decision.** One credential, verified against a hash, session in an `httpOnly` cookie. No
registration, no roles, no password reset flow.

**Consequences.** The login is a door for exposing the site to the internet, not an identity
system. If the library is ever shared, this is the decision that must be superseded first — the
data model already assumes a single owner (`book.added_at`, no `owner_id`).

---

## ADR-0012 — Offline is explicit per book, last write wins

**Status** Accepted · 2026-11-29

**Context.** "PWA" can mean anything from an installable shell to a fully offline catalogue.
Precaching everything is impossible (340 MB today) and full offline sync needs conflict resolution.

**Decision.** The shell loads offline. A book is available offline only when explicitly saved, and
its bytes are cached client-side. Progress is last-write-wins with a timestamp.

**Consequences.** No merge UI, no vector clocks, no operation log. The cost is that reading the
same book on two devices offline loses one side's progress; acceptable for a single reader.

**Amended by ADR-0023.** A write captured before the stored one is refused instead of overwriting
it, and the capture time lives in its own column.

---

## ADR-0013 — Node/TS + SQLite on the server

**Status** Accepted · 2026-11-29

**Context.** The VPS has 1 core and 2 GB. The client is TypeScript. The data is a catalogue plus a
few hundred MB of files — relational, small, single-user.

**Decision.** Node with TypeScript, `better-sqlite3` (synchronous, in-process), one process behind a
reverse proxy.

**Consequences.** One language and shared types between client and server; ~60–100 MB RSS, which
leaves room for the OS page cache that makes SQLite fast. Go would use less memory (~15–30 MB) and
is the fallback if RAM ever becomes the binding constraint; Python was rejected as the most
memory-hungry and the most deployment friction. Postgres was rejected: a second daemon on a 2 GB
box to serve one user.

---

## ADR-0014 — Accept full-file downloads for now

**Status** Superseded by ADR-0033 · 2026-12-03

**Context.** `foliate-js` fetches the whole file before opening (`fetchFile`), ignoring `Range`.
The prototype server already answers `206` correctly; the engine just does not ask. Over a network,
an 89 MB PDF is an 89 MB download before the first page.

**Decision (provisional).** Ship with full downloads for EPUB (typically < 20 MB) and revisit for
PDF, where pdf.js supports range loading natively.

**Consequences.** If revisited, the clean path is a custom loader: pdf.js `getDocument({ url, range })`
instead of foliate's `makePDF(file)`, keeping the same `Book` interface. Not worth the patch until
there is a real network to measure.

---

## ADR-0015 — The prototype was removed; the engine is documented, not vendored

**Status** Accepted · 2026-11-29

**Context.** A throwaway prototype validated the reading engine against the real library: EPUB,
PDF and AZW3 opened, positions restored, highlights painted. It lived in three untracked trees —
`spike/` (~112 KB of app and test scripts), `vendor/foliate-js/` (5.8 MB, pinned at `78914aef` plus
two patches) and `public/books/` (1.7 MB of fixtures). The owner asked to keep only the
documentation, and removing untracked trees also removes the only working copy.

**Decision.** Remove all three. Keep the measurements and the patch knowledge here. Do not vendor
the engine into the repository again until the application that consumes it is being written.

**Consequences.**

- Every number in `ARCHITECTURE.md` stays valid as a record, but nothing in the repo can reproduce
  it until the app exists. The provenance is this ADR.
- Re-vendoring means re-applying two patches to `pdf.js`. The code is exactly:

  ```js
  // replace:  new URL(`vendor/pdfjs/${path}`, import.meta.url)
  const pdfjsBase = new URL('./vendor/pdfjs/', import.meta.url)
  // Vite rewrites the URL above and drops the trailing slash
  if (!pdfjsBase.pathname.endsWith('/')) pdfjsBase.pathname += '/'
  const pdfjsPath = path => new URL(path, pdfjsBase).toString()
  ```

  and then delete `vendor/pdfjs/*.map` (7.4 MB of source maps that the glob would otherwise import
  as modules). Rationale in ADR-0009.
- **Ordering matters more than it looks.** Attach `load`, `relocate`, `create-overlay` and
  `draw-annotation` listeners **before** `await view.open(...)`. Attaching them afterwards misses
  the first section's events, which produced a false conclusion during the prototype ("PDF does not
  emit `relocate` on open"). It does: 1 event on open, 2 for EPUB.
- The prototype's browser checks (25 fixture assertions, 15 annotation assertions, a 10-book sweep)
  are gone with it. They were worth writing and should come back as the app's smoke suite, not as a
  side project.

---

## ADR-0016 — Selective CI, and a protected `main`

**Status** Accepted · 2026-11-29 · the `test` job it anticipated is ADR-0030

**Context.** There are no tests to run: the only checks are the build-time guards (token guard,
`tsc --noEmit`, bundling) and, now, the documentation links. Running the full build on every
Markdown edit spends minutes to prove nothing, while path-filtered workflows have a well-known
failure mode — if the trigger does not fire, the required check never reports and the PR waits
forever.

**Decision.** One workflow, three jobs. `changes` diffs the branch against its base and publishes
`code` / `docs`; `build` and `docs` are guarded by that decision. The workflow itself has no
`paths:` trigger, so the checks always report and a PR can never hang. The `build` job does not
call `npm run build` — it runs the token guard, `tsc --noEmit` and `vite build` as three steps,
because one combined log hides which invariant broke.

`main` is protected: pull request required (no approvals, it is a single user), squash merge only,
linear history, no force pushes, no deletions, and the `build` / `docs` checks required.

**Consequences.**

- A docs-only change costs a few seconds (`docs`), a code change costs a full build (`build`), and
  neither job runs work it cannot use.
- Adding a file type that belongs to neither group means extending the regex in `.github/workflows/ci.yml`.
  That is the one place the classification lives, on purpose.
- Skipped jobs report as success, so required checks work with the guard conditions.
- No tests means `build` is the only real gate. When the application lands it needs a `test` job
  with the same detection, not a fourth workflow.
- Branch protection binds agents too: they authenticate as the owner, and admin bypass is disabled.
  If it ever needs to be lifted for an emergency, it is a repository setting, not a commit.

---

## ADR-0017 — Authentication ships as Fastify + SQLite sessions

**Status** Accepted · 2026-11-29 · the two-root arrangement is superseded by ADR-0027, the
session TTL and the login throttle are narrowed by ADR-0041

**Context.** ADR-0011 fixed the model — one credential, session in an `httpOnly` cookie, no
registration — and ADR-0013 fixed Node/TS + SQLite. Neither said what verifies the credential,
where sessions live, or how the credential is created without a registration screen. The repo had
no server at all, and the client needed to stop being only a component sheet.

**Decision.**

- **Fastify 5** over bare `node:http` or Express. It gives hooks, JSON-schema body validation and
  `inject()` for tests; `node:http` would have meant hand-writing all three, Express would have
  added middleware for what Fastify already does.
- **Sessions are rows in SQLite**, not signed stateless cookies. A row makes logout real (deleting
  it kills the session) and password rotation revoke everything, at the cost of one indexed read
  per protected request. The cookie holds 32 random bytes; the table holds only their SHA-256, so
  a database leak cannot be replayed as a cookie.
- **Fixed seven-day TTL, no sliding renewal.** One write per login instead of one per request on a
  1-core box; the cost is signing in again after a week.
- **The credential comes from a CLI**, `npm run auth:create [--reset]`, which prompts without
  echoing and writes a scrypt hash (`N=2^15, r=8, p=1`). `user.id` is `check (id = 1)`, so a
  second owner is impossible rather than merely unused.
- **Login throttling in memory**: 10 failures per IP per 15 minutes. A persistent store would be a
  second failure domain; a restart only relaxes the limit.
- **No CSRF token.** `SameSite=Lax` plus JSON-only bodies: a cross-site form cannot send
  `application/json` without a preflight the API never allows.
- **Two client roots in one Vite project**: the sheet stays at `/`, the application at `/app/`
  (its own `index.html`), instead of promoting `src/` into the app. `src/` remains the visual
  contract the app consumes; `shared/auth.ts` holds the wire types both runtimes import.

**Consequences.**

- `npm run build` typechecks both runtimes; `npm test` runs the auth suite against
  `fastify.inject` with in-memory SQLite, so the suite is about one second and needs no server.
- Logout is server-side. Rotating the credential logs out every device.
- The session table grows only with logins; expired rows are pruned on the next login.
- If the library is ever shared (ADR-0011), the first thing to replace is the `id = 1` check and
  the session model, not the hashing.
- The throttle is per process, so a second instance behind a load balancer would multiply the
  attempt budget. That is a consequence of single-process by design (ADR-0013), not an oversight.

---

## ADR-0018 — Imports are parsed locally, stored by hash, and never trusted

**Status** Accepted · 2026-11-29 · narrowed by ADR-0042

**Context.** The catalogue needs one thing above all: when a file is dropped in, it appears with
the title and author the file claims, and it is obvious when the file claimed nothing. Real files
in the library settle the rest: EPUBs up to 65 MB, PDFs up to 89 MB, an AZW3, cover images from
300 KB to 2 MB, metadata that is sometimes an id, sometimes a path, and PDFs whose outline entries
outnumber the Info dictionary 167 to 1.

**Decision.**

- **Format comes from magic bytes**, never from the extension or the declared MIME type: `%PDF-`,
  `BOOKMOBI`, or a ZIP whose `mimetype` entry is exactly `application/epub+zip`.
- **Own parsers, no dependencies.** A minimal ZIP reader (central directory + `inflateRaw`), a
  tolerant XML reader for `container.xml` and the OPF, PDF `/Info` (with XMP as fallback), and the
  PalmDB/MOBI/EXTH header for AZW3. On a 2 GB box, loading a 65 MB archive or a 89 MB PDF into a
  parser is the failure mode to avoid; these read only the entries and windows they need.
- **Metadata is best effort, and the gap is visible.** Missing title → the file name, with
  `title_source = 'filename'`; missing authors → an empty list. Either one sets `needsReview` in
  the API, so the owner knows what to fix instead of guessing later.
- **Files are content-addressed**: `data/books/<xx>/<sha256>.<ext>`, staged in `data/tmp/` on the
  same filesystem so the final move is a rename. The client file name is kept for display only;
  it never becomes a path. Uploading the same bytes twice returns the existing book with
  `duplicate: true` and writes nothing.
- **Covers only from EPUB**, resolved through manifest `cover-image`, then `<meta name="cover">`
  (id or path), then a `cover.*` name, then the base name anywhere in the archive. PDF page
  rendering on the server would need a full PDF engine for one thumbnail; PDF and AZW3 covers stay
  generated from the palette on the client.
- **Authors are many-to-many** (`book_author` with `position`), a deliberate change from the
  single `author_id` in the planned model: the first real upload had two authors, and dropping the
  second silently is data loss. `person` stays canonical (`name`, `sort_name`).
- **Deletes are hard**, and remove the row, the bytes, the cover, then prune any `person`/`tag` row
  left unreferenced. There is no trash to restore from, and with a single owner there is nobody to
  ask.
- **Upload limits are configuration**, not code: `MAX_UPLOAD_MB` (200 by default), enforced by
  `@fastify/multipart` while streaming, with `413` before anything touches the database.

**Consequences.**

- Import costs one hash pass and a few small reads; in the real book, a 65 MB EPUB imported in
  ~0.5 s and the process stayed at ~137 MB RSS.
- A PDF whose Info object lives inside a compressed object stream is read as "no metadata" even if
  a title exists there. That is honest and flagged, not silently wrong; a real PDF parser is the
  upgrade path.
- EPUB 2 metadata is sometimes an image path relative to the wrong directory; the base-name
  fallback exists because one real book needed it.
- `GET /api/books/:id/file` is still missing, so books can be imported and browsed before the
  reader can open them. That is the next delivery, not an oversight.

---

## ADR-0019 — The app composes the sheet, with the real jacket on top

**Status** Accepted · 2026-11-29 · its client-side filtering is replaced by ADR-0039

**Context.** The catalogue API existed and `app/` was still a signed-in placeholder. The screen
had to show imported books, accept drops, edit metadata and delete, without growing a second
visual language or pretending the reader exists. It also forced two design-system questions:
`SearchField` kept its own state and `Dropzone` threw away the `File`, both of which the app
needs as a consumer, and the library has EPUB covers on disk while the sheet draws every cover
from the palette.

**Decision.**

- **No router.** One authenticated screen is not a route table. `App` renders the session gate,
  then `LibraryScreen`; overlays (import, edit, delete, details) are state, not URLs. A router
  arrives when a URL has to mean something (a book being read).
- **The generated jacket stays the fallback.** `LibraryCover` draws `CoverArt` from a tone/motif
  derived from the book's identity, then paints the server's cover image over it when
  `hasCover`. If the image 401s, 404s or never loads, the generated jacket is already there — no
  empty box, no layout shift. This narrows ADR-0004: *external* images were the thing to avoid;
  a same-origin image extracted from the book itself is the book's own cover.
- **Upload progress needs XHR.** `fetch` cannot report upload progress and a 65 MB EPUB over a
  network is exactly when it matters. Uploads run **one at a time** (the server hashes and parses
  each file), cancellable per file, and closing the panel aborts the queue.
- **Filtering and search are client-side.** The list is one request for the whole library; the
  screen filters by format, `needsReview` and a diacritic-insensitive search over title, authors
  and subjects. A single personal library does not need server-side query endpoints yet.
- **Editing sends the whole metadata set.** `PATCH` replaces authors and subjects rather than
  merging, so the form is the truth and the API has no partial-list edge cases. An empty title is
  rejected, an empty author list is allowed (and flags the book for review again).
- **Deleting asks once, then forgets.** A confirm dialog names the book and says it cannot be
  undone, because the server has no trash. The optimistic UI is not optimistic: the row goes away
  only after the server answers.
- **The design system grows only where the app needs it:** `SearchField` is now
  controlled/uncontrolled (`value`, `defaultValue`, `onChange`) like every other input;
  `DroppedFile` carries the browser `File`; `.azw3` joined EPUB/PDF in the dropzone and
  `BookFormat`. Each has its specimen behaviour unchanged.

**Consequences.**

- The library screen is `app/screens/LibraryScreen.tsx` plus small components; the sheet stays the
  visual contract and is not mounted by the app.
- Reading is visibly absent: the detail drawer says so instead of showing a dead button.
- Without a router, opening a book cannot be linked to or survive a reload. That is deliberate
  until the reader exists, and it is the first thing to change when it does.
- A 5,000-book library would make the client-side filter and the single list request the wrong
  shape; the pagination endpoint is a later, measurable decision.

---

## ADR-0020 — Book files are streamed from a guarded route, with a content-hash `ETag`

**Status** Accepted · 2026-11-29 · its ranges have a consumer in ADR-0033

**Context.** The catalogue could import a book but not give it back. Serving `data/books/`
as static files would expose the library without a session, and the reader needs a URL it
can fetch with the cookie. Downloading a 89 MB PDF also needs a validator and, eventually,
range support — pdf.js can request windows even though foliate-js currently asks for the
whole file (ADR-0014).

**Decision.**

- `GET /api/books/:id/file` sits behind the same session guard as the rest of the
  catalogue. The bytes are never mounted as a public directory.
- The **`ETag` is the stored SHA-256**, not a timestamp: the path is content-addressed, so
  the hash is a strong immutable validator. `If-None-Match` answers `304` before any file
  descriptor is opened.
- **One byte range per request.** `bytes=start-end`, `bytes=start-` and `bytes=-suffix` are
  answered with `206` + `Content-Range`; an unsatisfiable range is `416` with
  `Content-Range: bytes */<size>`. A malformed or multi-range header is ignored and the whole
  file is sent (`200`), which is valid and avoids `multipart/byteranges` for a client that
  never asks for it.
- **`If-Range` only compares the entity tag.** There is no `Last-Modified`; a date validator
  therefore behaves as a mismatch and gets the full file.
- **`inline` by default, `?download=1` for `attachment`.** The display name is the original
  file name, safely quoted and repeated RFC 5987-encoded in `filename*`; it never becomes a
  path.
- The body is a `createReadStream`, never a buffered `readFile`; a range opens only that
  window. A missing file on disk answers `404`, not a broken stream.
- The global `onSend` hook now sets `cache-control: no-store` **only when the route did not
  set a policy**, so the cover route's `private, max-age` is no longer overwritten.

**Consequences.**

- Downloads, resumed transfers and a future pdf.js range loader share one endpoint.
- The reader still fetches the whole file (ADR-0014); supporting ranges on the server did
  not change the engine's `fetchFile` behaviour. That remains the next measurable step.
- Content-type comes from the stored format, not the client's declared MIME.
- Serving the file is one indexed read plus a stream; it does not add a second storage layer.

---

## ADR-0021 — The engine is vendored under `public/`, loaded as a module script

**Status** Accepted · 2026-11-29 · the reader's file source is amended by ADR-0033

**Context.** ADR-0015 removed foliate-js with the prototype and said to bring it back when the
application that consumes it exists. The application now exists: the catalogue has covers,
the file route serves authenticated bytes (ADR-0020), and the first real screen after the
library is the reader. The engine is pinned at `78914aef`, is plain ES modules, and its
`pdf.js` needs the two patches from ADR-0009 and the pdf.js assets next to it.

**Decision.**

- **Vendored at `public/vendor/foliate-js/`**, not bundled. `view.js`, the format modules,
  `epubcfi.js`, `overlayer.js`, `progress.js`, the ZIP/FFLATE helpers and the pdf.js assets
  (minus 7.3 MB of source maps) are copied as-is; `LICENSE` is kept and `VENDORED.md` records
  the SHA, the patches and the update procedure.
- **Loaded with a module `<script>`**, not `import()`. Vite's dev server appends `?import` to
  every dynamic import, and a file in `public/` answers that with a 500 ("should not be
  imported from source code"). A script tag is what a public asset is for, is cached by the
  browser, and works unchanged in `dist/`, where Vite copies `public/` verbatim.
- **The reader is a screen, not a modal.** `ReaderScreen` replaces the library at
  `?book=<id>`; that query string is the first URL the app needed (ADR-0019 predicted it). No
  router was added; `popstate` and `pushState` are the whole mechanism.
- **The sheet components are the reader UI.** `ReaderToolbar` gained optional
  `counter`/`unit`/`canPrev`/`canNext`/`onDecrease`/`onIncrease`; `TableOfContents` accepts
  chapters without a printed page number; `ReaderSettings` gained a `pdf` variant that shows
  only zoom. Their specimens keep the original behaviour.
- **PDF and fixed-layout EPUB are canvases.** Only `zoom` is applied. Flowable EPUB/AZW3 get
  the margin and gap attributes plus an after style sheet with `!important` for background,
  ink, link colour, text size and line height; the publisher's typeface and details survive.
- **Listeners are attached before `open`.** `load`, `relocate` and the overlay events are
  registered on the element before `await view.open(file)`, because the first section's
  events fire during `open` (ADR-0015).
- **The file is downloaded whole.** `downloadBookFile` reads the response stream to report
  progress, then hands a `File` to the engine. Range requests remain a later decision
  (ADR-0014, ADR-0020).
- Settings persist under `library-reader-settings`; PDF zoom has its own key,
  `library-reader-zoom`, so changing EPUB type size cannot make a PDF open at 140%.

**Consequences.**

- 5.6 MB of public assets, lazy-loaded only when a book is opened; `vite build` copies them
  and does not fingerprint them. The production asset gap in ADR-0009/ADR-0015 is closed.
- Updating the engine means copying the same set from the new commit, re-applying the
  `pdf.js` patch, deleting the maps and updating `VENDORED.md` and this ADR.
- The sheet stays simulated: the specimen `BookPage` is not the reader and must not import
  the engine.
- The reader has no progress or annotations yet; that is the next delivery (step c), and the
  reader now has the right place to add them.

---

## ADR-0022 — Reading memory is per book, last write wins

**Status** Accepted · 2026-11-29

**Context.** The reader opened books but forgot them. ADR-0010 already fixed the key: a CFI
only means something inside the book that produced it. The remaining questions were where the
position lives, what a "position" is for a PDF, how often it is written, and how annotations
are stored without inventing a sync protocol before there is a second device.

**Decision.**

- **Two tables, both cascading from `book`:** `progress` has one row per book
  (`book_id` primary key, `cfi`, `fraction`, `section`, `updated_at`); `annot` has
  `id`, `book_id`, `kind` (`bookmark`/`highlight`/`note`), `cfi`, `excerpt`, `note`,
  `color` (`moss`/`sage`/`sand`/`opal`), `created_at`, `updated_at`. Deleting a book is still
  one operation; SQLite removes the memory with the bytes.
- **Every query carries the book id.** `GET`/`PUT /api/books/:id/progress`,
  `GET`/`POST /api/books/:id/annotations`, `PATCH`/`DELETE
  /api/books/:id/annotations/:annotationId`. There is no lookup by CFI alone, and an annotation
  from another book answers `404`, not a wrong row.
- **Progress is last write wins, with a server timestamp.** The client debounces relocations by
  900 ms, flushes on close, `pagehide` and `visibilitychange` with `keepalive`, and does not
  merge. This is the single-reader consequence already accepted in ADR-0012.
- **EPUB stores the range CFI** that `relocate` produced. **PDF and fixed-layout EPUB store the
  base page CFI** (`view.getCFI(section)`), because a range CFI inside a canvas text layer has
  not been verified to survive a reload; the page index is the honest position for now.
- **Restore before trusting.** The reader fetches progress before opening, then calls
  `view.resolveNavigation(saved.cfi)` on the opened book. A CFI that does not resolve is
  discarded and the book opens at the text start. This is what turns ADR-0010 from a review rule
  into a runtime guard.
- **Highlights are created from a text selection on flowable EPUB.** The selection gives the
  CFI and the excerpt; the annotation is painted through the engine's `draw-annotation` event
  with the app's own SVG highlight, and `create-overlay` replays every annotation that resolves
  to the new section, oldest first, because the engine keeps one paint per CFI (ADR-0024).
  Notes are annotations of kind `note` and are edited through `PATCH`.
- **PDF/fixed-layout offers bookmarks, not text highlights.** A bookmark is a base page CFI and
  works; drawing a range highlight on a canvas remains unverified and is not offered rather than
  shipped broken.

**Consequences.**

- Opening a book costs three small reads (detail, progress, annotations) plus the file. While
  reading, a write happens at most every 900 ms and not at all on an idle page.
- Progress is server-side, so a second device sees it on the next open without a sync
  protocol. Offline reading and conflict resolution remain unbuilt (ADR-0012).
- A corrupted or foreign CFI cannot break the reader: it is resolved after `open` and dropped
  when it fails.
- Highlight painting lives in the app, not in the vendored engine; updating foliate-js does not
  change the stored CFI or the drawing code.
- PDF text highlights remain a known gap, now explicit in the UI instead of a crash.

**Amended by ADR-0023.** Writes are ordered by the client's capture time in `progress.captured_at`;
`updated_at` keeps its meaning as the server's clock, and a write captured before the stored one is
refused with `applied: false` instead of overwriting it.

**Amended by ADR-0034.** A fixed-layout page now paints in its own document and a text selection on
a PDF produces a range CFI, so the bullet above that says PDF gets bookmarks "not text highlights"
describes what shipped here, not what ships now. Progress and bookmarks still store the base page
CFI; a highlight or a note stores the range it was selected from.

---

## ADR-0023 — Progress is ordered by the client's capture time, in a second column

**Status** Accepted · 2026-11-29

**Context.** ADR-0022 wrote progress last-write-wins with a server timestamp. The client debounces
900 ms and also flushes on close, `pagehide` and `visibilitychange`, so two writes can overlap and
the older one can land last; the reopened reader then restores the older position. A first attempt
compared the client's clock against `progress.updated_at`, which is the *server's* clock: a browser
one millisecond behind was refused forever, and two captures in the same millisecond were refused
silently, with a `200` that looked like success.

**Decision.**

- **Two notions of time, two columns.** `progress.updated_at` stays the server's `Date.now()` —
  "when the row changed", asserted by the existing tests. `progress.captured_at` (migration 5,
  nullable) is the client's `Date.now()` when the position was captured, stamped once per position
  and reused across retries.
- **Forward-only guard on `captured_at`:** `on conflict … do update … where
  excluded.captured_at is null or progress.captured_at is null or
  excluded.captured_at > progress.captured_at`. A refused write is not an error: the route answers
  `200` with the stored row and `applied: false`, so the client drops the obsolete snapshot instead
  of retrying or re-sending it.
- **Strictly increasing on the client:** `max(Date.now(), last + 1)`, so two positions inside one
  millisecond still have an order.
- **Clamped, not trusted:** the server clamps to `[0, now + 1 day]` and the body schema caps the
  value at year 2100, so a broken clock cannot freeze its own column.
- **A hung write is abandoned:** every PUT carries `AbortSignal.timeout(10 s)`, and the abort
  lands in the same retry path as a network error.

**Legacy behaviour.** A row written before this ADR, and a client that sends no `updatedAt`, both
have `captured_at is null`. A null capture in the *incoming* write is accepted (plain
last-write-wins, as before); a null capture in the *stored* row lets the next stamped write take
over. An old client's write clears the column again, so the two behaviours never fight.

**Consequences.**

- A late write cannot overwrite a newer position, whichever order the requests land in.
- One nullable column and one branch in the upsert; no client-visible change beyond the optional
  `applied` flag.
- Offline conflict resolution is still unbuilt (ADR-0012); this only makes the single-reader case
  honest.

---

## ADR-0024 — Annotation identity is positional, and the engine keeps one paint per CFI

**Status** Accepted · 2026-11-30

**Context.** ADR-0022 keyed annotations by a CFI and let the client paint them. Two
consequences only surfaced in use. The vendored `Overlayer` keeps a `Map` keyed by the raw
CFI and `add()` removes that key first, so two annotations sharing a CFI — a highlight and a
note from one selection, or one passage in two colours — share a slot, and deleting either
un-painted the other. And a bookmark stored `relocate`'s page CFI, which encodes the visible
range and therefore changes on every reflow: the toolbar compared strings, so the icon
hollowed out after A+/A− and the duplicate guard stopped matching.

**Decision.**

- **One paint per CFI is accepted, not hidden.** The newest of two annotations that share a
  CFI is the one painted: the client repaints the newest survivor after a delete, and
  `create-overlay` replays oldest-first so the newest lands in the slot last. Bookmarks are
  never painted and take no part. `draw-annotation` stays the single painter.
- **A bookmark is the page on screen, not a string.** New bookmarks store the precise page
  CFI (`relocate`'s, as before), so "go to" lands on the page. Matching resolves that CFI to
  a `Range` in the displayed section and asks whether its start point falls inside the
  visible range, half-open. That is not pedantry: the paginator derives page N's end and
  page N+1's start from one pixel coordinate and one straddling text node, so the same
  boundary point closes one page and opens the next, and an inclusive test would report the
  next page's bookmark on this one. A bookmark starting exactly at the range start is
  inside; exactly at its end is not. For fixed layout, where the CFI already is the base
  page CFI, the string is compared verbatim. One predicate decides the toolbar state, the
  add/remove decision and the duplicate guard.
- **No position, no match.** When a bookmark's CFI yields no anchor in the displayed
  section, the predicate answers false rather than falling back to "same section": a
  section-wide match is what made the toolbar claim every page of a chapter. Such a
  bookmark stays listed and deletable.
- **A CFI is resolved before the engine sees it.** `resolveNavigation` is not an oracle:
  `resolveHref` answers `null`, `resolveCFI` answers index -1 for a spine item that is gone,
  and an anchor can throw once the node path no longer exists, which
  `addAnnotation`/`deleteAnnotation` would surface as an unhandled rejection because the
  client calls them without awaiting. Resolution therefore requires a non-null result with a
  non-negative index, and every fire-and-forget paint carries its own `.catch`.
- **Clearing a note is explicit.** A note PATCH is skipped when the text is unchanged, an
  empty draft cannot be submitted, and an empty textarea only sends when the button says
  "Clear note"; a response that outlives its dialog no longer resets a newer draft.

**Consequences.**

- A highlight and a note on one passage both survive deleting the other; while both exist,
  the paint shows the newer colour.
- Bookmarking is page-precise and survives text size, line height, margins and window width,
  at the cost of resolving each bookmark's CFI on render (a string parse, no I/O). Page
  boundaries are the only fuzzy edge: a bookmark made on the last character of a page can sit
  on either side of the next page break.
- Nothing migrates: a bookmark stored under the old range CFI matches by position, so a
  reflow moves the page it points at only as far as the text moved.
- The client may no longer assume a stored CFI resolves. Progress keeps the ADR-0022 rule:
  resolve after `open`, discard on failure.

**Amended by ADR-0034.** A fixed-layout page answers `create-overlayer` and `getContents()` with an
`overlayer`, exactly like the paginator, and a re-rendered page is handed a fresh painter rather
than being asked to `redraw()` ranges that no longer exist. The one-paint-per-CFI rule, the
positional bookmark predicate and `draw-annotation` as the single painter are unchanged.

---

## ADR-0025 — The app reuses the sheet; a gap is an extension, not a fork

**Status** Accepted · 2026-11-30

**Context.** `LibraryScreen` shipped a grid of `BookCard` while `Shelf`, `SpineShelf`, `BookCover`
and `CoverArt` were already registered and unused by any screen. Nothing in the docs said which
one the library should be, so the app answered by writing its own markup, and the sheet's shelf
became catalogue-only by accident. The same trap is available for every one of the ~48
components: a new agent opens `app/`, does not recognise the piece it needs, and composes a
near-copy that then drifts.

The question also forced an answer on *why* the grid, so it is written down here instead of being
rediscovered: the library needs search, filters, `needsReview`, the extracted EPUB cover and a
shape that holds 5,000 books. `Shelf` is a fixed-height horizontal scroller with generated covers
only; `SpineShelf` is a single-selection showpiece where opening takes two clicks. Neither is a
browser. That is a reason to extend them, not a licence to ignore them.

**Decision.**

- **Reuse first.** Every screen in `app/` is assembled from `src/components/`. Before writing
  markup, read the component table in `README.md` and the sheet.
- **Extend second.** A missing prop, slot, variant or state is an edit to the existing component
  plus its specimen. `Shelf` gaining a real cover is the intended move; a second shelf is not.
- **Compose third.** An arrangement that belongs to one screen stays in `app/` and is built from
  the components that exist — `BookCard` wraps `LibraryCover`, `FileBadge`, `Badge`; it is not a
  rival `BookCover`.
- **Ask before creating.** A new component needs the user's agreement, with what is missing, why
  the existing one cannot carry it and what it costs. Silence is not agreement.
- **The grid stays the library layout** and `Shelf` is the shape for a continue-reading rail, not
  a replacement for the grid. Wiring the shelf in is a separate feature with its own branch.

**Consequences.**

- `src/` and `app/` stay one visual system: a token, a variant or an a11y fix lands once.
- A component in the catalogue that no screen mounts is now a smell to justify, not a default.
- Extending a shipped component is more expensive per change than writing a private copy — that is
  the cost accepted, because the copy drifts and the specimen does not.
- The rule is enforced by review: `AGENTS.md` (hard invariant + procedure) and
  `docs/CONVENTIONS.md` § 1 rule 11.

---

## ADR-0026 — The list carries the reading position, and the shelf is the sheet's

**Status** Accepted · 2026-11-30

**Context.** The library showed where every book was, except where the reader had left off: the
catalogue list carried no position, so the only way to resume was to remember the title. The sheet
already had the answer — `Shelf`, `BookCover` with a progress bar, `ContinueReadingCard` — and
none of it was mounted (ADR-0025). The rail also exposed the gap that made the shelf useless for
real books: its covers were generated only, while the app paints the file's own jacket on top.

**Decision.**

- **`progress` and `lastReadAt` join `BookSummary`.** One `left join progress` in `BOOK_SELECT`,
  so the rail is part of the same list request rather than N calls to
  `GET /api/books/:id/progress`. `lastReadAt` is `progress.updated_at` — the server clock that
  ADR-0023 already defines as "when this position was accepted", which is what "most recently
  read" means here.
- **Never opened is `null`, not `0`.** A book with no progress row is not a book at 0%; it is a
  book you have not opened. The rail filters `progress !== null`, and 100% is not "unfinished":
  the threshold is `>= 0.995` (one page from the end is finished often enough).
- **The rail is `Shelf`, extended — not a second shelf.** `BookCover` gained `coverSrc` (the
  generated jacket stays behind the image as the fallback, ADR-0019) and `Shelf` gained `ShelfBook`
  = `LibraryBook & { coverSrc?: string }` plus `onAction`, because its "Full shelf" link was
  rendered with no handler. This is ADR-0025 exercised, not restated.
- **`app/components/LibraryCover.tsx` is gone.** It was `BookCover` plus the overlay image; once
  `BookCover` owns `coverSrc`, keeping it would be the second implementation ADR-0025 forbids.
  `BookCard` and `BookDrawer` mount `BookCover` directly.
- **The rail steps aside while searching.** A query is about the grid; resuming is not a search
  result. Filters do not hide it — they are about the catalogue, not about the shelf.
- **The grid stays the library layout.** The rail is additive: it holds the books you are *in*,
  the grid holds the books you *have*.

**Consequences.**

- One list request, no extra round trip, and the payload grows by two fields per book.
- `BookDetail` inherits both fields for free; `insertBook`/`updateBook` return through `getBook`,
  so an import or an edit answers with the current position without a second read.
- The sheet now shows an image it did not have before, through a palette-built data URI in the
  specimen: `BookCover`'s fallback is exercised without an external request.
- A finished book disappears from the rail with no "read again" affordance yet. That is the next
  gap, and it belongs to the rail, not to a new component.

---

## ADR-0027 — The application owns `/`, the sheet moves to `/components`

**Status** Accepted · 2026-11-29

**Context.** ADR-0017 gave each client root its own `index.html` and left the sheet at `/` because
it was the only thing that existed; the application answered `/app/`. The application has since
become the product — sign-in, import, the library, the reader — while the sheet is the visual
contract a developer consults. Sending a reader to `/app/` and a newcomer to a component catalogue
inverts that: the root URL of a personal library showed specimens, not books.

**Decision.**

- **`index.html` is the application.** It moved to the project root, so `/` is the library; its
  entry script stays `app/main.tsx`. `app/index.html` is gone.
- **`components/index.html` is the sheet**, served at `/components`. The script stays
  `src/main.tsx`; nothing in `src/` or `app/` had to move, because the two entries were always
  separate bundles over the same `src/index.css`.
- **Both entries stay separate Vite inputs.** `build.rollupOptions.input` maps them to
  `dist/index.html` and `dist/components/index.html`; the app is not merged into the sheet and the
  sheet is not shipped to readers who never open it.
- **`/components` without a trailing slash is rewritten, not redirected.** A dev/preview
  middleware maps it to `/components/` before Vite's history fallback, which would otherwise answer
  with the application's `index.html` and silently render the library at the sheet's address. No
  router is added: two entries, two URLs, as before.
- **The token guard scans the new location.** `scripts/check-tokens.mjs` lists
  `components/index.html`, and CI's changed-file regex counts `components/` as code, so the sheet's
  entry cannot drift out of the guard by moving.

**Consequences.**

- `/` is the product and `/components` is the reference. Bookmarks to `/app/` break; this is a
  single-user app with no external links, so no redirect is kept.
- A static host in front of the bundle must serve `components/index.html` for `/components/`;
  Vite dev and `vite preview` handle it, and a bare `/components` is covered by the middleware.
- The sheet and the app still share one token set, one palette and one build, which is what makes
  ADR-0019 and ADR-0025 enforceable: the catalogue is one URL away from the product that consumes it.
- If a real router ever lands in the app, it takes `/` only — the sheet's address is a build
  input, not a route.

---

## ADR-0028 — The browser is the spine shelf, in rows

**Status** Superseded by ADR-0029 · 2026-11-30

**Context.** ADR-0025 kept the library as a grid of jackets and left `Shelf` for the rail; ADR-0026
mounted the rail. The list that survives search and filters still rendered `BookCard`s, so the
screen showed the sheet's jackets rather than the sheet's identity — the spines on a plank. The
request was to make the filtered list a shelf *through* `SpineShelf`, not beside it: several rows,
each on its own plank, responsive.

**Decision.**

- **`SpineShelf` grows rows, it is not forked.** `rows` packs the books into as many rows as the
  measured width holds and draws a plank under each one; `expand` (default `true`, the sheet's
  showpiece) turns the chosen spine into its cover. A consumer that wants one click per book
  passes `expand={false}`. The single-row form and its horizontal scroll are unchanged.
- **Rows are packed in JavaScript, from measured width.** CSS `flex-wrap` cannot insert a plank
  between flex lines, and a plank segment per spine breaks at every gap; so a `ResizeObserver` on
  the shelf reports its content box and `packRows` greedily fills each row. The spine width, the
  expanded width and the gap are the same three numbers the spines render with — the packer cannot
  measure one width and the DOM draw another.
- **The library mounts `rows expand={false}`.** Browsing costs one click, not two: the spine opens
  the book's drawer, which carries the jacket, the metadata, edit and delete. The showpiece flow
  (select, then open) stays for the sheet.
- **`BookCard` is deleted, not kept beside it.** The drawer is the only detail surface; a second
  layout nobody mounts is the smell ADR-0025 named. `Skeleton` gains a `spine` variant so the
  loading state has the shelf's shape instead of a grid's.
- **The jacket stays in the rail and the drawer.** A 46 px spine has no room for a cover; the
  continue-reading rail still paints the extracted EPUB cover, so ADR-0019/0026 lose nothing.

**Consequences.**

- Every spine is a button in a `<ul>`; a 5,000-book library renders 5,000 of them and packs in
  O(n) per render. That is the same order as the grid it replaced, so nothing regresses — but if
  it ever hurts, virtualization is a new decision, not a tweak.
- Row membership changes with the window width: rows are layout, not data, so nothing is stored.
- The spine prints the format; `needsReview` is only visible in the drawer, so the "Unclassified"
  chip disappears from the browser. The filter still isolates those books, and the drawer still
  says so; a per-spine marker is unproven at 46 px and was not added.
- The spill at the end of a row is empty shelf, not stretched books: a row is packed, never
  justified. That is what keeps a 46 px spine a spine.

---

## ADR-0029 — The browser is the sheet's shelf, in rows

**Status** Accepted · 2026-11-30 · supersedes ADR-0028, narrows ADR-0025

**Context.** ADR-0028 made the filtered list a wall of spines. Once it was on screen the trade was
visible: a 46 px spine hides the jacket the file carries, and the format badge and title were the
only thing a person could read while browsing. The list should be the shelf the app already has —
the **Continue reading** rail — but for every book: rows of jackets, each row on its own plank,
as many rows as the width needs. Same request as ADR-0028, different shape: extend `Shelf`, do not
draw a second shelf.

**Decision.**

- **`Shelf` grows `rows`.** A row holds as many covers as its width allows and the next one starts
  a new plank. The single-row rail is unchanged (`rows` off), so Continue reading keeps its
  horizontal scroller and its "Full shelf" link.
- **Rows are packed from measured width, using each cover's own width.** Cover heights stagger on
  purpose (138–166 px), and `aspect-cover` turns a height into a width, so the packer walks the
  heights instead of dividing the row evenly. A `ResizeObserver` on the shelf reports its content
  box and a resize repacks. JavaScript again rather than CSS: `flex-wrap` cannot insert a plank
  between flex lines, and a plank segment per cover breaks at the gaps.
- **`BookCover` gains an optional `style`.** The height is now a number the packer and the DOM
  share (inline `height`), not a class the packer would have to parse; `aspect-cover` keeps doing
  the arithmetic. Everything that passes `className="h-[…]"` today still works.
- **The library mounts `Shelf rows` with the real jacket and `progress`.** Search and the filters
  decide which books stand on it, a click opens the drawer, and a book with a stored position gets
  its bar — the same signal as the rail, without a bar on every unopened book (`progress > 0`).
- **ADR-0028's spine browser is reverted, not kept beside the shelf.** `SpineShelf` loses `rows`
  and `expand` and is the single-row showpiece the sheet registered; its specimen and the
  `Skeleton` `spine` shape go back with it. `BookCard` stays deleted: the browser is `Shelf`.
- **The loading state is the shelf's shape.** `SkeletonShelf` is two rows of cover shapes on
  planks, so the list does not jump when it arrives.

**Consequences.**

- A cover's title and author are on the jacket (generated or real); format, `needsReview`, size and
  dates stay in the drawer, as they did with the spines.
- A 5,000-book library renders 5,000 covers in rows. Covers are lazy images and the packing is
  O(n) per render, the same order as the grid it replaced; virtualization is a new decision if it
  ever hurts.
- Row membership changes with the window width: rows are layout, not data.
- A stagger means rows end at different points and the greedy packer leaves the leftover at the
  right of each row — an empty shelf, never stretched jackets. That is the shape of the thing, not
  an unfinished layout.

---

## ADR-0030 — The browser suite drives the real app, with files the engine can open

**Status** Accepted · 2026-12-01 · the `test` job ADR-0016 anticipated

**Context.** `server/*.test.ts` covers authentication and the catalogue over `fastify.inject`:
routes, SQL, scrypt, hashing, ranges. Nothing covered the client, and the browser checks that once
verified the engine died with the prototype (ADR-0015). So the app had no automated answer to
"does it still start, import a book, open it, remember the page?", while the last three PRs
(ADR-0026, 0028, 0029) rewrote the screen that feeds the reader. Verification was a person and a
click.

Two things ruled out the cheap option. A jsdom suite cannot run the engine: `foliate-view` is a
custom element with a **closed** shadow root, it renders the book in an iframe fed from a `blob:`,
PDF goes through a canvas and a `pdf.js` worker, and all of it is loaded as a module script from
`public/` (ADR-0021). Mocks would test the mocks. And the existing fixtures could not be read even
by a real browser: `buildEpub` ships an empty `<spine/>` and `buildPdf` a `/Kids []`, because the
importers never look inside a book. The engine does.

**Decision.**

- **Playwright Test**, Chromium only, one project, one worker. `npm run test:smoke`.
- **Two servers, both real, neither reusable.** `playwright.config.ts` starts the API with
  `npm run start` (the production entry point, not a test double) on its own port with
  `DATABASE_PATH` / `DATA_DIR` under `.tmp/smoke`, and Vite on another port with `API_URL` aimed at
  that API. `reuseExistingServer: false` on both: a busy port fails loudly, where reusing a
  developer's `npm run dev` would silently test the wrong database through the wrong proxy.
- **The seed is part of the server command** — `npm run smoke:seed && npm run start`. The store is
  empty and the owner credential exists before the first request, without depending on whether
  Playwright runs `globalSetup` before or after `webServer`. `e2e/seed.ts` deletes and recreates
  `.tmp/smoke` from a **constant** path, never from an environment variable: a stray `DATA_DIR`
  cannot aim it at `data/`.
- **Four checks, all through the UI.** The gate (anonymous, wrong password, right password);
  import → shelf → reader → page turn → TOC navigation → close → reload → **Continue reading**;
  PDF import → fixed-layout renderer → `1 / 3` → `2 / 3` → page bookmark; `Escape` closes a drawer
  before it closes the reader.
- **Assertions stay outside the reader.** Ready is the toolbar readout leaving `—`, not the spinner
  stopping; "the engine really rendered" is the text of its `blob:` content frame. A cover page is
  still a valid page (ADR-0021) — the check is that a *page exists*, not that it has text.
- **The fixtures grow, they are not replaced.** `buildReadableEpub` (nav document, cover, three
  chapters of prose) and `buildReadablePdf` (real cross-reference table, media boxes, content
  streams) join the metadata builders in `server/test/fixtures.ts`. One file, both suites.
- **CI gains a third job.** `smoke` uses the same `changes` detection as `build`, caches
  `~/.cache/ms-playwright` keyed on `package-lock.json`, installs `chromium --with-deps`, and
  uploads `.tmp/smoke/results` when it fails.
- **Vite ignores `.tmp/`.** The suite writes traces and screenshots while the dev server is
  watching; a page reload mid-test is not a flake worth debugging.

**Consequences.**

- ~20 s on this machine for four specs. The first run on a cold CI runner downloads Chromium
  (~130 MB) unless the cache hits.
- It is a **smoke** suite, not a matrix: one viewport, light theme only, no golden images. Visual
  regressions stay a human review of the sheet; a screenshot baseline is a new decision.
- It asserts the engine as it behaves, not as it ought to. Foliate reports the position fraction at
  the **end** of the visible page, so the first page of a three-chapter book reads `33%` and the
  toolbar's previous arrow is enabled there. The suite asserts that the readout *moves*, so fixing
  the engine will not break the test.
- The specs share one library (`mode: 'serial'`): import, read and remember are one road, and a
  failed spec skips the rest. Each spec still names the state it depends on.
- `npm run typecheck` gains a third config (`tsconfig.e2e.json`); Playwright transpiles without
  checking types, so without it the suite would be the only untyped code in the repository.
- **Vite is started with `--host 127.0.0.1`.** Measured on the first CI run: without it the dev
  server binds `localhost`, which resolves to `::1` first on the runner while the health probe asks
  `127.0.0.1`, and the whole failure surfaced as `Timed out waiting 60000ms from config.webServer`
  with nothing else in the log. The suite names the host it probes on both sides.
- Server-side security is not re-verified here: the `auth` suite already covers it without a
  browser, and this suite signs in like a person.

---

## ADR-0031 — The shell is a service worker; a book is offline only when saved

**Status** Superseded by ADR-0064 · 2026-12-02 · implements ADR-0012

**Context.** ADR-0012 decided the shape — installable shell, explicit per-book download, last
write wins — and then nothing was built. The app could only be used with a network: a cold start
offline showed a browser error, a saved position could not be written, and there was no manifest,
no worker and no icon. The four states that have to survive a dead network are different in kind:
the **shell** is one small document plus assets, the **catalogue** is JSON, a **book** is up to
89 MB, and a **position** is a write that must eventually reach SQLite.

**Decision.**

- **A hand-written worker**, `public/sw.js`, no Workbox, no build step. It precaches the shell
  document, the manifest, the icons and the reading engine (`/vendor/foliate-js/*.js`, ~250 KB),
  because a book saved today must open on the first offline visit, not only after a book was read
  online once. `vendor/pdfjs/` (5.3 MB) is **not** precached: it caches itself the first time a PDF
  is opened, and a reader who never opens one should not download it.
- **Three fetch rules and no more.** Navigations: network first, the cached document when the
  network is gone (every navigation is stored under `/`; the query string is the app's business).
  Same-origin assets: cache first, refreshed behind (the build's hashes make them immutable).
  `/api/*`: **never cached**, except `GET /api/books/:id/cover`, which never changes under one id.
  A cached `401`, catalogue or progress answer would be a lie the app cannot see through.
- **Book bytes live in IndexedDB**, not in the worker's cache: `app/lib/offlineStore.ts` keeps one
  record per saved book (`bytes` + the detail it was saved with). A 89 MB PDF in `localStorage` is
  impossible, and in the Cache API it could not be evicted one book at a time or listed for the
  UI. Saving is an explicit act from the book drawer, shows the download fraction, and is offered
  only while the network is up.
- **Snapshots live in `localStorage`**: the last catalogue the server answered with, the owner's
  name, and the last position per book. Small JSON, read synchronously on boot. They are what make
  a cold offline start render the shelf instead of the sign-in form; the cookie is still the only
  session, and the first `401` clears the name and signs out.
- **Writes made offline are queued, one per book, newest capture wins**, and flushed on mount, on
  `online` and after sign-in. The server already refuses a capture older than the stored one
  (ADR-0023), so a flush can never move a position backwards; nothing here has to merge.
- **The page hands the worker what it already fetched.** The visit that *installs* the worker
  loaded its scripts before the worker existed, so on `controllerchange` (and on `load` when one is
  already in control) the page posts `performance.getEntriesByType('resource')` and the worker
  fetches them into the shell cache. Without this the first offline boot has the document and none
  of the scripts.
- **The reader loses nothing without a network.** `openBookFile` prefers the network and falls back
  to the saved bytes; the detail comes from the saved copy; the position comes from the device's
  own record instead of the `GET` that failed; a book nobody saved answers "not saved on this
  device" rather than spinning.
- **The worker is registered in production and in the smoke suite only**
  (`import.meta.env.PROD || VITE_ENABLE_SW === '1'`). In `npm run dev` a cache-first worker over
  Vite's module graph would serve yesterday's source.
- **The icons are generated**, `scripts/make-icons.mjs` → `public/icons/*.png`: the same three
  spines and plank as `Wordmark`, in `palette.json` colours, encoded by hand (no dependency, no
  external image). `npm run icons` rewrites them.

**Consequences.**

- **Measured, and it cost an afternoon:** Vite's dev responses carry `Vary`, so `cache.match(req)`
  missed entries `cache.put` had written — the worker answered `net::ERR_FAILED` for modules it
  was holding. Every lookup passes `{ ignoreVary: true }`; the cache key is the URL.
- A first offline boot requires one controlled page load. That is what the warm handover fixes;
  it is verified in `e2e/app.spec.ts` by asserting the engine is cached and then reading a book
  with `context.setOffline(true)`.
- **PDF offline is a second-class citizen**: it works once the pdf.js bundle has been fetched in
  that browser (any PDF opened online). Precaching 5.3 MB on install to cover a case that resolves
  itself was not worth it — recorded in `ARCHITECTURE.md` as a gap, not a bug.
- **Annotations do not queue.** A highlight or note created offline fails with its toast; the
  queue covers positions only, because an annotation needs a server id the client cannot invent.
  **Amended by ADR-0037.** The id is minted by the client, so annotations queue too, in
  `library-pending-annotations`, and the drawer marks the card until the flush lands.
- Covers accumulate in `library-covers` and are not pruned when a book is deleted; they are a few
  KB each and bounded by the number of books ever opened.
- The shell cache is versioned by a literal in `sw.js` (`VERSION`). Forgetting to bump it on a
  change that alters the shell means a stale document served network-first with stale assets
  behind it — the bump is part of shipping the worker.
- The worker is a **browser** decision, so it needs HTTPS (or `localhost`): behind the reverse
  proxy of `AGENTS.md`, installability and offline both depend on TLS being in place.
- The app is now 20 CSS/JS KB larger on first load and 250 KB of engine prefetch at install; on a
  2 GB VPS that is client-side weight only, and the API learned nothing new.

---

## ADR-0032 — The reading rail belongs to the jacket, and reads over it

**Status** Accepted · 2026-12-02

**Context.** Two reports, one cause. The shelf's progress rail was drawn inside `CoverArt` —
a `3px` strip at the jacket's bottom edge, `bg-black/15` trough, `bg-cover-paper/90` fill — and
`BookCover` painted the book's own cover image *after* it, `absolute inset-0`. So

1. a pale jacket lost the rail almost entirely: a 90%-opaque paper fill over a light cover is
   white on white, and a 15% black trough is the palest grey on the palest surface; and
2. any book with a real jacket showed **no rail at all** — the image covered it. That is every
   imported EPUB (its cover is extracted at import) and no PDF from the fixtures, which is why it
   read as "EPUBs have no progress bar". Progress itself is format-agnostic: the list joins
   `progress` by book id (`server/catalogue/repository.ts`), the same for EPUB, PDF and AZW3.

**Decision.**

- **The rail moves to `BookCover`, painted last.** `CoverArt` is art; the reading state is the
  jacket's, and the component that stacks the jacket image is the one that knows the order. The
  `progress` prop leaves `CoverArt`, so there is one place that can put a bar on a cover.
- **The pair of colours comes from the "objects" tokens, not the theme.** The trough is
  `bg-scrim/55` (the ink scrim), the fill `bg-cover-paper` (the same paper the sheet's generated
  jackets use). The two are fixed in both themes, like the cover they sit on, and their contrast
  is internal to the bar: a pale cover gets a dark trough, a dark cover a paper sliver. Neither
  depends on the jacket's own luminance, which no static pair can match.
- **A pill, inset, with a hairline ring.** `h-1` (4 px) rather than 3, `inset-x-1.5 bottom-1.5`,
  `rounded-full`, `ring-1 ring-scrim/40`. A full-width strip flush to the edge has no silhouette
  of its own; the ring keeps the pill visible on a white jacket and the paper fill on a black one,
  which is the one case (`progress = 1` over a pale cover) where the trough is gone.
- **The lettering reserves the band.** The jacket's type block ran to 9% of the cover's width from
  the bottom — 8.6 px on a shelf cover, less than the 10 px the pill occupies — and the first
  measurement had the rail cutting through the format line (`EPUB`). `CoverArt` sets
  `p-[9%] pb-[14%]`, one value for every jacket, so covers with and without progress keep the same
  title position and the rail always has its own footer.
- **The sheet shows the case that failed.** `CoverSpecimen` renders the rail over a generated
  jacket, over a pale stand-in jacket and over a mid-tone one; the shelf specimen keeps a jacket
  image plus progress on the second book.

**Consequences.**

- Every cover with progress shows it, and the fill reads at 2% as well as at 98%: the trough is
  what carries the reading of "how much is left".
- The rail is taller on the smallest cover in the app (`ContinueReadingCard`, 74 px, where the
  lettering has already stepped aside), and the jacket's title block sits ~5% of the width higher
  on every cover. That is the visible cost of the reserved band, accepted for one position.
- The format line and the rail no longer share pixels: measured on a 96 × 144 px cover, the rail
  occupies 10 px from the bottom edge and the lettering ends at 13.4 px.
- `aria-hidden` stays: the rail is a second rendering of a number that both neighbours already
  state (`ContinueReadingCard` prints the percentage, the drawer prints the position). A
  `role="progressbar"` inside the cover's button would announce it twice.
- Nothing stored moved: this is a `BookCover` change. The progress values, the list response and
  the extracted jackets are untouched, so no re-import and no migration.

---

## ADR-0033 — A PDF is read by ranges; an EPUB stays a download

**Status** Accepted · 2026-12-03 · supersedes ADR-0014, amends the file source in ADR-0021

**Context.** ADR-0014 shipped full-file downloads and deferred the range loader for PDF until there
was a network to measure. Every open of an 89 MB PDF therefore paid 89 MB before the first page,
even though ADR-0020 had already taught the route `206`/`416` with a content-hash `ETag`. The
server side had no consumer.

pdf.js already reads by ranges: foliate's `makePDF` builds a `PDFDataRangeTransport` and answers
each request with `file.slice(begin, end).arrayBuffer()`. What is missing is a source that asks
the server for those slices, because `view.open` only fetches a URL whole. An EPUB cannot use
ranges well: a zip's central directory is at the end, so every entry lookup would be another round
trip for a file that is usually small.

**Decision.**

- **`app/lib/reader/range.ts` is a file-shaped source, not a patched engine.** It exposes `size`,
  `slice().arrayBuffer()`, and the `arrayBuffer()` that `view.open` duck-types on to tell a source
  from a finished book. foliate's own `makePDF` does the rest, so the vendored tree stays untouched
  and `makePDF` is not copied into `app/`.
- **64 KiB blocks, the same `rangeChunkSize` pdf.js asks in.** The engine's format probes (`isZip`
  reads four bytes, `isPDF` five) and the first page share one request, and blocks are memoised: a
  page's several reads do not become several round trips.
- **The first block is fetched before the engine sees the file.** Its `Content-Range` is the only
  authoritative size — the catalogue's is a hint taken at import — it answers the probes for free,
  and a failure there still has the saved copy to fall back to. Once pdf.js is mid-open there is no
  clean way back.
- **Only a PDF over the network takes this path.** EPUB and AZW3 stay whole downloads; a PDF opened
  offline is read from IndexedDB as a `File`, exactly as a saved copy always was.
- **The opening phase is indeterminate.** A range load has no completion fraction to show: page 1
  of the fixture needs 132 KB of 4 MB and pdf.js will never ask for the rest. The full-file progress
  bar stays on the download path; the range path shows the size and a spinner instead of a
  percentage that would sit at 3%.
- **Every range request carries the reader's `AbortSignal`.** foliate's transport never aborts on
  its own, so closing a slow open is the only thing that stops pdf.js asking for more.
- **A `200` is not an error.** A proxy that strips `Range` sends the whole file; it is kept and
  every later slice is answered from memory instead of retrying the range.

**Consequences.**

- Measured by `e2e/app.spec.ts` against a 4,198,217-byte PDF whose objects sit behind a 4 MiB
  comment: page 1 paints after **three range requests and 134,985 bytes — 3.2% of the file**. Every
  answer is `206` with a `Content-Range` total, and turning to page 2 adds slices without fetching
  the rest.
- The block cache holds only what pdf.js asked for. Reading every page of an 89 MB book still ends
  with every block in memory, which is the old behaviour's floor, not a regression; a reader who
  goes back to an early page gets it from the same map.
- Range answers are `no-store` like every other file response, so a re-open fetches its windows
  again. The offline answer stays "save the book", not "the browser cached it".
- A PDF opened offline, or after a failed range probe, goes through the saved copy; when there is
  none, the reader explains instead of hanging.
- EPUB and AZW3 are unchanged and still report byte progress, because their download really is
  one.
- `view.open`'s `arrayBuffer` check is a vendored contract nobody wrote down: a source without it
  is treated as a finished book and `open` throws on `sections`. The range source carries the
  method, and `AGENTS.md` records it for the next source-shaped object.

---

## ADR-0034 — A fixed-layout page paints in its own document, and a PDF highlight is a range CFI

**Status** Accepted · 2026-12-04 · amends ADR-0022 (the PDF bullet) and ADR-0024

**Context.** ADR-0022 shipped page bookmarks for PDF and said why: a range CFI inside a canvas text
layer had not been verified to survive a reload, so the reader offered what it could prove. The
bookmark has been the only annotation a PDF could carry ever since, which is the one thing readers
do most.

Two things were in the way, and only the second one was the CFI.

The **painter** is the engine's. `view.js` asks the *renderer* for one `Overlayer` per content
document (`create-overlayer` → `attach`) and draws every annotation through it, but
`fixed-layout.js` never asked for one: `getContents()` returned a bare `{ doc }` with a
`// TODO: index, overlayer` beside it. `view.addAnnotation()` resolves a CFI, looks for a page
whose index matches, finds nothing, and returns as if it had painted. No overlay, no error.

The **range** was a real risk, but a measurable one. foliate's PDF handler re-rendered the page's
text layer into the same container on every zoom without clearing it, so each zoom appended a
second copy of the page at the new scale and left the previous spans in the document. A CFI built
before the zoom therefore pointed at spans that were still in the DOM and no longer where the text
was drawn — a highlight that drifts, not one that breaks.

**Decision.**

- **The fixed-layout renderer answers the same contract as the paginator.** `create-overlayer` is
  dispatched per page document, `attach` puts the SVG over the page and keeps it for
  `getContents()`, which now answers `{ index, overlayer, doc }`. Dispatched at frame load for a
  page that never re-renders itself (`onZoom` absent), and after each `onZoom` settles for a page
  that does.
- **A re-rendered page gets a fresh painter, not `redraw()`.** `Overlayer.redraw()` re-asks a
  `Range` for its rects, which is right for a reflow in the same document and wrong for a rebuilt
  one: pdf.js replaces the text layer, so every range the old painter holds is dead. The old SVG is
  removed and a new one announced, and the app repaints from `create-overlay` — the path ADR-0024
  already established for a new section. No second paint path exists.
- **The PDF handler clears the text layer before rebuilding it.** One page, one text layer, one
  deterministic node path. This also stops a zoom from duplicating the page's text for selection.
- **A PDF selection produces a range CFI like an EPUB's.** `view.getCFI(index, range)` with the page
  index; `annot` keeps `{ cfi, excerpt, color }` and its storage, routes and wire types are
  untouched.
- **Identity is positional within the page's text layer, and that is enough.** The layer is a
  function of the page's content, not of the zoom: the same file read by the same engine commit
  rebuilds the same spans, so a highlight survives close, reload, zoom and a re-render. A future
  pdf.js that changed the layer's structure would orphan them — the annotation stays listed and
  deletable and simply stops painting, which is the failure an EPUB CFI already has after a source
  edit. Content-addressed highlights are not in the CFI model for either format.
- **Two kinds of CFI, two jobs.** Progress and bookmarks keep the base page CFI ("where am I", page
  granularity, stable across zoom); highlights and notes keep the range they were selected from
  ("which passage"). `bookmarkOnCurrentPage` still compares page CFIs verbatim for fixed layout.
- **A page with no text layer offers nothing to select.** A scanned PDF gets bookmarks and nothing
  else, without a message pretending otherwise.

**Consequences.**

- `e2e/app.spec.ts` proves the whole path on a fixture PDF: a selection in the page's text layer
  paints, survives close and reload, survives a zoom (the marked old painter is gone and a new one
  is drawn), appears in `AnnotationsPanel`, and deletes cleanly from both the panel and the page.
- The vendored tree now has three patch sites instead of two: `pdf.js` asset resolution, the
  `fixed-layout.js` painter contract, and the `pdf.js` text-layer reset. `VENDORED.md` lists all
  three. A re-vendor that drops the middle one loses PDF highlights **silently** — nothing throws,
  the painter is simply never asked for — so the patch has to be re-applied from that file, not
  remembered.
- The overlay is a plain absolutely positioned SVG inside the page document with
  `pointer-events: none`, so pdf.js's text selection and its annotation layer keep working
  underneath; clicking a highlight still opens the drawer through the engine's own `hitTest`.
- A fixed-layout EPUB gets the same painter for free. Its pages are not re-rendered by a handler,
  so one overlay lives as long as the page and CSS scaling moves it with the text.
- Annotations are still created online only; a highlight made offline is still a backlog item
  ("Annotations created offline"). **Amended by ADR-0037.** That item shipped: a highlight or a
  note made with no network is queued and synced on reconnect.

---

## ADR-0035 — The sheet is smoke-tested from its own registry

**Status** Accepted · 2026-12-05 · covers the second entry point ADR-0030 left out

**Context.** ADR-0030 built the browser suite for the application at `/` and said so in its
consequences: "the sheet at `/components` is not covered at all". The sheet is where every visual
decision in this repository actually lives — ~48 specimens, both themes, eight sections — and the
only thing that ever checked it was a person scrolling it. The failure it invites is quiet: a
specimen that throws takes the whole render tree down, and a specimen that returns `null` leaves an
empty stage that looks like a spacing bug. `npm run build` cannot see either, since the types are
fine and the bundle still builds.

**Decision.**

- **The registry moves out of `App.tsx`.** `src/catalog/sections.ts` holds `sections` as plain data
  (no JSX, no imports), and `App.tsx` imports it. The index, the render tree and the browser test
  read one list, so "registered" has one meaning and cannot drift into two. Importing `App.tsx` from
  a spec would have dragged React and every component into Node for a list of ids.
- **`e2e/sheet.spec.ts` asserts the structure in both directions.** Every section in the registry
  exists once, carries its title as an `h2`, and its header count equals `items.length`. Every
  `[id, Name]` is an element with that id, inside that section, with the name as its `h3` — and its
  stage holds something: an element, or text, with a box. Then the specimen-shaped sections found
  in the DOM (`section > div > header > h3`, the shape `Specimen` alone produces) must equal the
  registry, so a rendered-but-unregistered specimen fails too. The index nav's anchors are compared
  to the registry in order (`#section` then its items), which is the same claim from the reader's
  side.
- **One overlay is walked with the keyboard.** The `Dialog` specimen: the trap lands on the first
  control, the page behind it does not scroll, `Shift+Tab` off the first wraps to the last and `Tab`
  off the last comes back, six `Tab`s never leave the panel, `Esc` closes it, the lock is released
  and focus returns to the button that opened it. Every overlay in `src/` uses the same
  `useFocusTrap`, so one walk covers the contract.
- **Dark is checked as variables, not as a class.** Toggling the header's `ThemeToggle` must set
  `class="dark"` / `data-theme="dark"` / `aria-pressed`, **and** change `--canvas` plus the computed
  `background-color` of `body` and of a specimen's card. Toggling back must restore both. A class
  that flips while the variables do not is exactly the bug a screenshot of one theme cannot catch.
- **No golden images, still.** ADR-0030 deferred pixel baselines "after the suite is stable, not
  before"; nothing here changes that. A diff that is green while a token drifts is worse than no
  diff, because it teaches the suite to be ignored.

**Consequences.**

- CI needs no change: `smoke` runs `npm run test:smoke`, which picks up the new file. It costs about
  nine seconds and needs no session — `/components` is public, so it runs before or after the app
  spec and shares no state with it.
- `src/catalog/sections.ts` is now the single place a component is registered. The five-step
  checklist in `AGENTS.md` and `CONVENTIONS.md` points there instead of at `App.tsx`.
- The test leans on `Specimen`'s markup: a section wrapping a header with the name and a stage div.
  Changing that markup means changing the spec in the same branch — recorded here so the coupling
  is a fact, not a surprise.
- A new specimen needs no test edit. A new section needs none either. Only the registry changes,
  which is the point of reading it.
- What stays uncovered: one viewport (1280×800), no screenshot comparison, and nothing about the
  app's screens beyond what `app.spec.ts` already drives.

---

## ADR-0036 — pdf.js is warmed when a PDF is saved, not at install

**Status** Superseded by ADR-0064 · 2026-12-05 · amends the precache in ADR-0031, narrows gap 1

**Context.** ADR-0031 precached the foliate modules at install so a saved book opens on the first
offline visit, and deliberately left `vendor/pdfjs/` out: 5.3 MB that "caches itself the first time
a PDF is opened". The second half of that sentence is true and it is the wrong test. The person who
saves a PDF and then goes offline is precisely the person who has not opened it yet, and without a
cached engine the reader shows its failure state — which reads as "this book is broken", not "the
engine was never downloaded". The gap was recorded as item 1 of the backlog because the fix is
small and the failure is silent until someone is on a train.

The bytes decide where they belong. `pdf.mjs` is 802 KB, `pdf.worker.mjs` 2.1 MB, the two style
sheets 14 KB and `standard_fonts/` 804 KB — 3.7 MB to render any PDF at all. `cmaps/` is another
1.7 MB spread over 169 files that only a CID-keyed CJK font asks for.

**Decision.**

- **Two lists in the worker, two moments.** `ENGINE` stays where it was, awaited by `install`.
  `PDFJS` — the renderer, its worker, the two style sheets and every file in `standard_fonts/` —
  is warmed into the same shell cache when a PDF is **saved**. Nothing about the install changes,
  so `VERSION` does not move and existing caches stay valid.
- **The app asks, after the bytes are on the device.** `save()` in `app/lib/offline.tsx` posts
  `library-warm-pdf` when `book.format === 'pdf'`, through `navigator.serviceWorker.ready` so the
  install a first visit started is awaited rather than raced. It is best effort: the save stands on
  its own, the drawer already says the book is on the device, and a failed warm only means the
  first offline open caches pdf.js the first time it can.
- **`standard_fonts/` is in, `cmaps/` is out.** A document that names Helvetica and embeds no font
  file — the common case, and the shape of every fixture here — cannot draw a glyph without the
  standard set; 16 files and 804 KB is a fair price. A CMap is conditional, 169 requests tomorrow
  for a table one document needs, and the fetch handler already caches the single table a document
  asks for on its first online open. So a CJK PDF saved offline fails its **first** offline open:
  recorded in gap 1 and in `VENDORED.md`, not hidden.
- **`warm()` resolves both shapes.** The page hands over absolute URLs, the precache lists hold
  paths; both are resolved against the worker's own origin before being cached. (The first wiring
  passed bare paths straight to `new URL()`, which throws — the smoke test caught it in one run,
  which is the reason the test asserts the cached asset rather than the toast.)
- **The regression is a test, not a claim.** `e2e/app.spec.ts` imports a PDF nobody has opened,
  saves it, waits for `pdf.mjs`, `pdf.worker.mjs` and `LiberationSans-Regular.ttf` to be in the
  cache, kills the network, reloads, opens the saved copy and asserts the fixed-layout readout
  (`1 / 3`) and a populated text layer, plus zero failed `/vendor/` requests. It was verified
  failing with the warm call removed.

**Rejected.**

- **All 5.3 MB at install.** Every reader pays for a format they may never open, and the install —
  which gates the first offline boot — waits on megabytes. ADR-0031 ruled exactly this out for the
  shell; nothing here makes it a better idea.
- **A generated manifest of the vendored tree plus a build-time guard.** It would cover CMaps too,
  but it is a generator, a manifest and a check to keep three directories in sync, for 1.7 MB of
  CJK tables. The two hard-coded lists are smaller than the machinery that would watch them, and
  `VENDORED.md` is where the update procedure already lives.
- **Warming at first PDF open instead of at save.** It is the current behaviour, and it is the bug:
  the first open is the one that may have no network.

**Consequences.**

- Saving a PDF costs about 3.7 MB once per device, fetched in the background after the book's own
  bytes are stored; the toast does not wait for it. The files stay cached across saves, so a second
  PDF is free.
- An EPUB-only reader downloads none of it, and the install stays at ~250 KB of engine.
- Re-vendoring now regenerates two lists, not one. `VENDORED.md` says so, and says `standard_fonts/`
  is what goes stale silently.
- The page→worker contract is two message strings, duplicated on purpose — a comment in each file
  names the other, because the worker cannot import from `app/`.
- Offline CJK PDFs remain a narrow second-class case: gap 1 is narrowed, not closed.

---

## ADR-0037 — An annotation's id is minted where the annotation is created

**Status** Accepted · 2026-12-06 · closes the backlog's *Annotations created offline*, narrows
gap 1, amends ADR-0031 and ADR-0034 · the snapshot half of gap 1 closed by ADR-0043

**Context.** ADR-0012 and ADR-0031 made offline explicit and per book: a book is on the device
because the owner saved it, and a write made with no network queues. Positions got away with it
because a position is one row per book — a flush is a `PUT` that replaces it, and the capture-time
guard orders the replays (ADR-0023). An annotation could not queue at all: `annot.id` was
`integer primary key autoincrement`, so a highlight made on a train had no identity until the
server answered, and the queue has nothing to dedupe on when it flushes. The result was the one
thing a reader notices: positions survived the trip home and highlights vanished.

The id is the whole problem. Everything else the queue needs already exists — `localStorage`, the
`online` flush, the toast.

**Decision.**

- **The client mints a v4 UUID and it is the primary key.** `annot.id` becomes `text primary key`
  and holds exactly what the creating device sent. The reader has an identity at the moment it
  paints the highlight, which is the moment the network is least likely to be there.
- **`POST` is an idempotent insert, not a create.** `insert … on conflict(id) do nothing`, then
  read the row back scoped by `(book_id, id)`. A replayed flush answers `200` with the stored row
  where a first write answers `201`, and it never updates: a retry that arrives after an edit must
  not undo the edit. An id belongs to one book — the same UUID posted to another book is a `404`,
  not a move.
- **`createdAt` rides along, clamped.** The client's creation time is stored in `created_at` after
  the same 24 h clamp the progress guard uses, so a highlight made offline is dated the day it was
  made and sorts by it. `updated_at` stays the server's clock. An older shell that sends no
  `createdAt` gets "now", which is what it meant.
- **An older shell still works.** `id` is optional in the request body; without one the server
  mints a UUID. A cached app shell keeps creating annotations, it just cannot queue them — which
  was also true before this ADR.
- **The client shows the row before the request.** `saveAnnotation` mints the id, prepends the row,
  paints it, and posts. A failure the server may still take (status `0`, or `5xx`) queues the
  annotation and the drawer marks the card **Not synced**; a `4xx` a retry would fail the same way
  removes it and says so; a `401` signs out. The flush runs on `online` and after sign-in, next to
  the position queue.
- **A queued create can be deleted but not edited.** Deleting it drops the queue entry, and sends
  the `DELETE` anyway because the create may have landed with only its answer lost — a `404` is
  the ordinary answer for one that never did. Editing waits for the sync, because a note patch
  needs a row to patch; the card offers no Edit until then.
- **The paint slot stops comparing ids.** `newestAtCfi` used `id > id` to pick which annotation
  paints a shared CFI. A UUID orders nothing, so the list order decides: it is newest-first
  everywhere it is built (the server orders it, a create is prepended), the survivor is the first
  match, and `create-overlay` replays the list backwards so the newest lands last.
- **The migration rebuilds the table.** Version 6 creates `annot_next`, copies every row with a
  generated v4 UUID, drops the old table and renames. The table is small, nothing references it,
  and the cascade from `book` comes from the `references book(id) on delete cascade` in the
  rebuilt table. A row whose book is already gone is skipped: one orphan would abort the
  migration, and the boot with it. `MIGRATIONS` is exported so `server/db.test.ts` can build a
  version-5 library and migrate it for real.

**Rejected.**

- **A `client_id` column beside the integer id.** Two identities for one object: the drawer would
  key by one and `PATCH`/`DELETE` by the other, and every offline row would need a placeholder id
  replaced on sync — a remount of the very row it is trying to keep. The id is the thing that
  should be minted early; adding a second one does not change that.
- **A placeholder in the integer id space** (`-Date.now()`, a reserved range). A second namespace
  to reason about, collisions between tabs, and the remap on sync anyway.
- **Server-minted ids, as today.** The queue cannot dedupe an id it does not know, so a lost
  response means either a duplicate highlight or a lost one. That is the bug, not the design.
- **An upsert that updates on replay.** It makes a stale replay able to overwrite a note written
  after the flush. `do nothing` is enough for idempotency and cannot lose an edit.
- **Tombstones and a merge policy for two devices.** Still open (backlog item 4, gap 1): a set
  converging between two offline readers is a different problem from one client replaying its own
  create, and it deserves its own ADR.

**Consequences.**

- A highlight is durable when the reader makes it, not when the network agrees. The price is a
  queue that can outlive a restart and a card that says it is not in the library yet — the drawer
  never claims a sync that has not happened.
- The list order now honours the client's clock within the 24 h skew. A device whose clock is a
  day fast dates its own annotations at the clamp; they sort at the top, and nothing is lost.
- `annot.id` is a UUID in every URL, log line and test. The route validates its shape, and that
  validation runs before the session guard, so a malformed id answers `400` and the "every reader
  route requires a session" test uses a well-formed one.
- An offline open still lists only the creates this device made: the annotation list is not
  snapshotted in `localStorage`. Recorded in gap 1, not hidden.
- The queue is retried on a 30 s interval while the app is online — a `5xx` leaves no event to
  wait for — and another tab's flush refreshes the badge through the `storage` event, so *Not
  synced* is never a state that needs a reload to clear.
- A queue entry can be lost to a full `localStorage` or refused for good by the library. Both are
  now said out loud: the reader does not toast "saved on this device" for something it could not
  keep, and a flush reports what it dropped instead of letting the badge vanish as if it synced.
- The regression is a test, not a claim: `e2e/app.spec.ts` highlights a passage with the network
  off, asserts the card says **Not synced**, reconnects, asserts exactly one row on the server
  under a UUID, and reopens the book to find the card synced. `server/reader.test.ts` proves a
  replay is a `200` with the same row, that an id cannot cross books, and that the capture time is
  clamped; `server/db.test.ts` migrates a version-5 library and checks the rows, the index and the
  cascade.

---

## ADR-0038 — A genre is a closed set derived once, and the owner can overrule it

**Status** Accepted · 2026-12-07 · closes the backlog's *Genres* item

**Context.** `tag.kind` accepted `genre` from the first schema and nothing wrote it. Browsing was
therefore by subject, which is free text: a BISAC path (`Fiction / Fantasy / Epic`), a publisher's
own vocabulary, sometimes a single word. Two files that mean the same thing say it differently, so
a filter built on subjects cannot be a set of stable chips. The alternative, letting the file write
whatever genre it likes, moves the problem instead of solving it: the chip row then grows with the
library and every spelling becomes a separate shelf.

Subjects also cannot be reused as genres. They are the file's claim about the book, they are quoted
in the drawer and searched as written, and collapsing them into a vocabulary loses exactly the text
the reader may want to see.

**Decision.**

- **The set lives in `shared/books.ts`.** `GENRES` holds twenty entries in canonical order, `Genre`
  is derived from it, and `isGenre` is the only guard. Order is part of the contract: it is the
  order genres are stored, sent and painted in.
- **It is closed on the wire.** The `PATCH` body schema enums the same list and caps it at five, so
  an unknown genre is a `400` rather than a new tag row; the repository also skips a stored `genre`
  tag that is no longer in the set when it builds the response, so an older library cannot smuggle
  one onto the wire.
- **The importer derives it, once.** `server/import/index.ts` keeps the cleaned subjects and passes
  them to `genresFromSubjects` (`server/import/genres.ts`). That function is a rule table over
  segments: BISAC's `/` is a separator (also `;`, `|`, `,`, `\`), each segment is lowercased and
  word-matched, the matches are deduplicated, sorted by `GENRES` and capped at five. It is pure and
  has no I/O, so the table is testable on its own.
- **Compound subjects never leak into their parts.** `Science Fiction` is fiction and science
  fiction, not science; `Historical Fiction` is fiction and historical fiction, not history; a
  juvenile subject is fiction and children. Nonfiction and fiction are exclusive in both
  directions: `Nonfiction`, `Non fiction`, `Non-fiction` and `Juvenile Nonfiction` all give
  `nonfiction`, and `fiction` standing alone gives `fiction`.
- **Subjects are never rewritten.** They are stored verbatim (deduplicated, cleaned, capped at
  twenty) under `kind = 'subject'`, genres under `kind = 'genre'`, and a replacement touches one
  kind only: a genres `PATCH` leaves the subjects alone and a subjects `PATCH` leaves the genres
  alone. The two namespaces are separate rows in the same `tag` table.
- **The owner overrules the table by hand.** `EditBookDialog` offers the set as checkboxes, stops at
  five, and sends `genres` only when the owner actually changed it. Every other field of that patch
  existed before genres did, so it is safe to send from a stale copy; the genre list is a
  replacement, and a replacement of `[]` from a copy that merely predates genres would delete the
  server's set.
- **A genre gap is not a review signal.** The drawer says the book has no genre yet; the word
  **Unclassified** stays bound to `needsReview` (ADR-0028), because a reader who is shown one and
  presses the other must not find an empty shelf.

**Rejected.**

- **Free-text genres stored beside subjects.** The chip row becomes the library's vocabulary, which
  is what the free-text subjects already were; nothing could be validated, and no two imports of
  the same book would agree.
- **Deriving genres at read time from the stored subjects.** Cheaper, and wrong twice: a rule change
  would silently reclassify a library without anyone importing anything, and the owner's hand pick
  would have to live somewhere else anyway, so the derived list would need a precedence rule over
  it. Deriving once at import makes the stored row the truth.
- **Reusing `subject` rows for genres.** One namespace for two kinds, and `Fiction` as a subject
  would become indistinguishable from the genre, including in the drawer that shows the file's
  wording.
- **A `genres` text column on `book`.** It is a set with a filter and a facet, and `book_tag` plus a
  `kind` already models it; a comma-separated column cannot be indexed, renamed or deleted cleanly.
- **Anchoring nonfiction to the whole segment.** The first table did, and the asymmetry was
  measurable: `Nonfiction` read as nonfiction alone while `Non fiction` and `Non-fiction` read as
  both genres, and `Juvenile Nonfiction` lost nonfiction altogether. It is now one rule per side of
  the pair, with the exclusion carried by a lookbehind.
- **Normalising an old catalogue snapshot to `genres: []`.** It erases the difference between
  "unknown" and "the owner chose none" at the boundary where the copy on this device is read, and
  the edit dialog would then be entitled to delete a set it never saw.

**Consequences.**

- A wrong subject costs a genre, never the subjects: the owner fixes both in the drawer, and the
  file's wording stays on screen.
- Adding a genre is an edit to `shared/books.ts` and, usually, one rule in the table. The `PATCH`
  enum, the cap and the fallback in `genresFromSubjects` move with the constant; there is no second
  list to forget.
- The five-genre cap is enforced twice, in the table and in the body schema, because the owner can
  pick by hand where no file text is involved.
- A catalogue snapshot written by a shell that predates genres has no `genres` field at all. The
  snapshot type says so (`SnapshotBook`), every read falls back with `?? []`, the drawer says
  **No genre yet.**, and the dialog does not send the field, so a stale copy cannot delete the set.
- The regression is measured, not asserted: `server/genres.test.ts` covers the spellings, the
  compound subjects and the cap, `server/books.test.ts` imports real EPUBs and proves a replacement
  touches one tag kind only, and `e2e/app.spec.ts` edits a book whose genres the client never saw
  and proves the server's set is unchanged.

---

## ADR-0039 — The shelf is a page, and the cursor is the last book it showed

**Status** Accepted · 2026-12-08 · closes the backlog's *The library pages, instead of one list*

**Context.** `GET /api/books` answered with every book, and `LibraryScreen` filtered that list in
memory. ADR-0019 shipped it deliberately and called server-side pagination "a later, measurable
decision"; this is the measurement.

At ten books the shape is free. At three thousand it is not. The old response is 683 KiB of JSON
for 3000 summaries, each carrying every author and tag; the browser parses it, holds it, and
re-runs a diacritic-insensitive scan over every book on every keystroke. On the 2 GB / 1 core VPS
that is the whole request budget for one shelf.

**Decision.**

- **The collection route is a page.** `GET /api/books` takes `q`, `format`, `genre`,
  `needsReview`, `sort`, `cursor` and `limit`; it answers `{ books, nextCursor, total,
  totalBytes, genres }` (`shared/books.ts`). `limit` defaults to 60 and the schema refuses more
  than 200 with a `400`, so the largest page the API advertises is the largest it answers (the
  repository clamps again as a second line, never silently as the only one). `needsReview` is a
  real boolean: `true` is *the books that need review*, `false` is *the books that do not* — a
  query parameter that means "no filter" half the time is a trap for the client that sends it.
- **The cursor is a keyset over `(added_at desc, id desc)`.** It is opaque base64url of
  `addedAt:id`, minted by the server and refused with `400` when it does not decode. The next page
  is `added_at < c.addedAt or (added_at = c.addedAt and id < c.id)`, which a composite index
  answers in place. Migration 7 adds that index, drops the single-column `book_added_at` its
  leftmost prefix replaces, and indexes the rail's `progress(updated_at)`.
- **One folding rule, two runtimes.** `shared/search.ts` is `foldForSearch` (NFD, diacritics
  dropped, lowercased, trimmed). The client filter uses it and `openDatabase` registers it as the
  SQL function `fold`, so the shelf a snapshot filters and the shelf a query answers agree, and
  `Sebald`/`SÉBALD`/`sebald` are one needle. `%` and `_` are escaped through `like … escape '\'`.
- **The `q` needle covers the fields the box promised.** Title, author names, subjects and genres
  (with `-` read as a space, so *science fiction* finds the genre). It is the same field set the
  client filter used, so moving it to the server did not quietly narrow the search.
- **The chips that select a set are the query.** Format, genre and `needsReview` cannot be answered
  over a page: filter page one and page two becomes unreachable. `offline` stays client-side,
  because "saved on this device" is not a server fact and sending the saved ids would make the URL
  grow with the device's state. A live page is the answer and is shown as it arrived: the client's
  copy of the predicates is for the two sets no request answered, the snapshot a cold boot shows
  and the books saved on this device, so it can never be stricter than the query that produced the
  page (a server hit the shelf dropped is the header contradicting the shelf).
- **The Offline shelf is the device's set, not a page of it.** The provider holds the detail each
  saved book was stored with, so the chip draws those books directly: a saved book older than page
  one is readable with the network off, and `Load more` (which a snapshot cannot offer) is not
  part of that shelf. The sentence above it counts the device's books, not the server's.
- **The reading rail is its own query.** `sort=reading` orders by the progress clock, unfinished
  only (`FINISHED_FRACTION`), and never pages: the rail is six books, and an old book read
  yesterday is not necessarily on the newest page. It also skips the count/sum and the distinct
  genre facet: the rail reads `books` and nothing else, and those two full-library scans would run
  twice on every shelf load for a plank of six. Its `total` is the plank's own length and its
  `genres` is empty.
- **The genre chip row is a facet, not the page's genres.** The response carries every genre the
  library holds, in `GENRES` order, so a chip does not appear only after loading page three.
- **The shelf appends on request.** A `Load more` button, keyboard reachable by construction, not
  an infinite scroll. The header counts the filtered total (`60 of 2,431 books`), not the page.
  Requests are guarded by a sequence id, so a slow answer for an abandoned search cannot overwrite
  a newer shelf; the search box is debounced 250 ms because a keystroke is not a query.
- **The snapshot is every page this device has seen, merged by book id.** `localStorage` keeps the
  union of the pages that were answered, newest first and bounded at 1000 books; a search or a chip
  adds its hits to it and never replaces it with its own page, because the page on screen is one
  query and the copy is the device's. An edit rewrites the one book where it sits, and a book saved
  for offline reading is written into the copy as it is saved, so the Offline chip can always find
  what the device holds. The count and the facets are recomputed on the device. A delete or an edit
  also trims the facet of a genre whose last carrier on the shelf it removed, because the next load
  is not guaranteed: a chip that outlives its books opens an empty shelf. The next load answers
  with the library's own facet again, unloaded pages included. A cold offline boot shows a shelf,
  not the whole library; the banner already says it is the saved copy (ADR-0031).

**Rejected.**

- **`LIMIT/OFFSET`.** The cost grows with the offset, and the order is `added_at desc`: importing a
  book at the top shifts every page by one, so a reader paging through the library sees a duplicate
  and misses a book. The keyset is anchored to the last row the client already holds.
- **Client filtering over the loaded pages.** It is the current shape with extra steps: the set is
  only correct while every page is loaded, which is the thing being removed.
- **Infinite scroll.** It hides the boundary, gives the keyboard nothing to press, and cannot say
  how much of the library is on screen. The button states it: `Showing 60 of 2,431`.
- **A server-side Offline filter.** The saved set lives in IndexedDB per device; the server would
  have to receive it on every request, which is device state in a URL.
- **FTS5 for the search.** A second schema, a tokenizer and a tokenised match semantics that is not
  the substring rule the client had. `like` over `fold` is the same rule, and the cost is measured
  below. It is the lever to pull when the measurement says so.
- **A folded `title`/`name` column maintained at write time.** Correct and indexable, but it adds a
  migration, four write paths to keep honest, and `%needle%` still cannot use an index. The page
  cursor is the part that needed the index; the search is a scan either way.
- **A window-function `count(*) over ()` in the page query.** One statement, but SQLite computes the
  whole window (and sorts it) to answer; the separate `count`/`sum` is the same scan without the
  sort, and the facet is one small `distinct` over tags.

**Measured.** `server/pages.test.ts` seeds 3000 books through `insertBook` and times the route with
`app.inject` on Node 24, on the VPS-class box this repository is developed on. The numbers are a
representative run; wall-clock varies by ±30% between runs on one core, which is why the assertion
is on payload, not on a stopwatch:

| Request | Books | Payload | Time |
| --- | --- | --- | --- |
| First page (`limit=60`) | 60 | 13.8 KiB | 27–35 ms |
| Second page (cursor) | 60 | 13.8 KiB | ~3 ms |
| Search (`q=measured book 1599`) | 1 hit | 0.3 KiB | ~60 ms |
| What this replaced (every row, authors and tags) | 3000 | 683.3 KiB | 30–48 ms |

The page is 49× smaller than the response it replaces, which is the number that matters: the
client used to parse 683 KiB and hold 3000 summaries to paint 60 covers. The first request also
pays its one-time warm-up; a warm page is ~3 ms. The count and the facet scan the library
on every request, and a search folds every row in JavaScript (no index helps a substring), so a
search is the one request that still costs tens of milliseconds at this size.

**Consequences.**

- The page cursor is settled: the index makes page *n* cost what page one costs, and an import at
  the top no longer shifts a page under a reader.
- Search is the slow request and the ADR names its ceiling: ~60 ms at 3000 books on one core. At six
  figures the next step is a stored folded column (or FTS5), not a different cursor.
- A cold offline boot shows the pages this device has seen, not the whole catalogue: a search adds
  its hits to the copy rather than replacing it, so the shelf survives a query. The banner says the
  catalogue is the saved copy, and `Load more` extends it when the network returns. Past 1000 books
  the copy keeps the newest, which is why a book saved for offline reading is written into it as it
  is saved.
- `server/pages.test.ts` walks 130 books through the cursor and asserts every book exactly once in
  `(added_at, id)` order; `e2e/app.spec.ts` seeds a shelf past one page, proves the first request
  is 60, searches for a book that was never loaded, presses `Load more` with the keyboard, and
  proves the search left the stored catalogue larger than it found it. It also proves the rest of
  the review's edge cases: a hyphenated subject found by two words, the chip of a genre whose last
  book was deleted, a renamed book's rail card, and a saved book older than the loaded page opening
  with the network off. The seeder is idempotent and the expected total comes from the route's own
  count query, so a CI retry of the serial group reads the same library instead of 140 fillers.

---

## ADR-0040 — Two offline readers converge by id, and a delete leaves a tombstone

**Status** Accepted · 2026-12-08 · closes the backlog's *Two devices offline on the same book*,
narrows gap 1 · supersedes ADR-0037's rejected *Tombstones and a merge policy for two devices —
still open (backlog item 4)*: the item is decided here · *The annotation list is still not
snapshotted* narrowed by ADR-0043

**Context.** ADR-0023 ordered positions by the client's capture time and ADR-0037 gave an
annotation an id the creating device mints, so a write can queue and a flush can replay. Both are
single-reader fixes: there is one writer, the guard only orders that writer's own replays, and a
delete removes the row. Two devices on the same saved book break that in three places.

1. **A position.** Both devices queue a position, both capture times are plausible — each is the
   device's own clock — and the guard picks one. But the loser never learns it lost:
   `flushOfflineProgress` records the stored row only when the write was `applied`, so the device
   whose capture was refused keeps *its* position in `library-positions` and reopens there.
2. **A create whose answer was lost, later deleted.** The queue entry survives the write it did
   not see succeed (ADR-0037), the other device deletes the annotation, and the replay inserts it
   again: `insert … on conflict(id) do nothing` has nothing to conflict with once the row is gone.
3. **A delete with no network.** The `DELETE` fails with a network error, the reader is told
   "could not be removed", and the one act that costs nothing locally is the one that is lost.

A position is a scalar with one row: last capture wins, and the fix is the loser accepting the
winner. An annotation set is a set: losing one silently is worse than asking, so an id converges on
its own and a delete has to leave a record instead of erasing the only one.

**Decision.**

- **Positions keep the ADR-0023 rule, unchanged.** One row per book, forward-only on
  `captured_at`, a refused write answers `200` with the stored row and `applied: false`. There is
  no vector clock and no merge: convergence is one line of client repair — a refused flush records
  the **stored** position in the device snapshot, so the device that lost adopts the winner instead
  of keeping a position the library does not hold. Two captures that are equal still refuse the
  second, so the stored row stands.
- **An annotation converges per id, on the same capture time, and a delete is a tombstone.**
  Migration 7 adds `annot.deleted_at` (nullable). A live annotation is `deleted_at is null`; a
  delete keeps the row and stamps the column with the client's capture of the delete. The list and
  every other read filter tombstones out, and a partial index (`annot_live`, same columns as
  `annot_book`, `where deleted_at is null`) keeps the list query the same shape it was.
- **A delete always beats the row it tombstoned; only a strictly newer create revives the id.**
  The two writes are not symmetric, and the asymmetry is the rule. `DELETE` on a live row
  tombstones it unconditionally: it never compares `deletedAt` against `created_at`, because the
  repository floors the stamp at `created_at + 1` (next bullet), so a tombstone always postdates
  the row it hides — a delete captured 30 s before the create still wins, and that is deliberate:
  the device that says "remove this" is the device holding the row. From then on the id stays
  deleted, and the only write that undoes it is a create whose `createdAt` is **strictly newer**
  than `deleted_at`; that revival answers `201`, like a create, because the row was written and
  not re-sent. A create captured at or before the tombstone answers `409 deleted`, and a create
  with no capture time cannot revive one at all: it was stamped with the server's clock, so it has
  nothing to prove it is newer, and the only client that replays an id is the queue, which always
  carries the capture. `POST` inserts a new row or replays a live one as a `200` with the stored
  row (ADR-0037, unchanged); `DELETE` on a tombstone answers `204` and moves `deleted_at` forward
  only, so a replay cannot weaken a veto. `PATCH` and `getAnnotation` see live rows only: a stale
  note patch can neither edit nor revive a deleted annotation.
- **The delete's capture travels as a query parameter.** `DELETE /api/books/:id/annotations/:id?deletedAt=<ms>`,
  clamped by the same 24 h skew as a position and a create. It is a parameter of the request, not a
  document, so it does not get a body on a method that has no use for one.
- **A delete stamps `max(Date.now(), createdAt + 1)`, and the repository enforces the floor.** A
  device whose clock stepped back between making a highlight and deleting it must still have its
  delete beat the create it is undoing; this is the strictly-increasing rule ADR-0023 already uses,
  applied to the pair the delete resolves. The client stamps it, but the ordering is not the
  client's to keep: a row may be dated ahead of the server clock (a create up to the 24 h skew), and
  `?deletedAt=` lets any capture in, so `deleteAnnotation` floors the stamp at the stored
  `created_at + 1`. Without that floor a delete captured "now" on a future-dated row stores
  `deleted_at < created_at`, and the create gate revives the annotation on the next replay — the very
  failure this ADR exists to close.
- **Deletes queue on the device.** `library-pending-annotation-deletes` holds `{ bookId, id,
  deletedAt }`, flushed after the creates — a create then a delete of one id therefore ends absent
  in either order — and retried on `online` and the 30 s timer beside the create queue. The reader
  hides the row at once and the list subtracts queued deletes from what the server answered, so a
  reopen before the flush does not bring the row back. When the device has no room to keep the
  removal, the row stays on screen and the toast says the removal will not happen: hiding it there
  would show as done what was just admitted to be impossible.
- **A queued delete has no card, so nothing claims it synced.** The row is gone from the panel;
  the toast says "Removed on this device", which is all this device knows. *Not synced* stays what
  it was: a create that exists on screen and not in the library.
- **`409 deleted` is news, not a refusal.** The flush drops that entry, reports it as
  `superseded` and says the annotation was removed on another device; the online create path does
  the same. The provider keeps those ids so that a reader which is open drops the row it painted —
  the library does not have it, and a badge clearing without the row going would be the same lie
  in a different place. A `4xx` a retry would fail the same way keeps its old meaning: the library
  refused it, said out loud.
- **The annotation list is still not snapshotted.** Convergence is defined at the moment the
  network returns, and both devices then read the server's list, which is the only place the two
  sets can agree — so it does not need the snapshot, and gap 1 stays open for offline *reading*.
  A snapshot would also need tombstones on the wire and a merge on every read, and it would let an
  offline open show rows another device has already deleted, which is the lie ADR-0031 refused for
  `/api/*`.

**Rejected.**

- **Vector clocks, a CRDT set, per-field last-writer-wins.** An id is minted by one device and
  never written by two at once; the only cross-device question left is whether that id exists, and
  two timestamps answer it. A version vector would put a blob in every row of a SQLite table on a
  2 GB VPS to decide nothing this does not.
- **A second table of tombstones, beside `annot`.** A join or a second query on every list and
  every create, a foreign key to keep straight, and a delete that has to move a payload between
  tables. One nullable column and one partial index keep the id, the book scope and the cascade
  exactly where ADR-0037 put them.
- **Hard delete, plus "never replay a create that might have landed".** The queue cannot know: the
  answer that said so is exactly what was lost. ADR-0037 chose to replay and take the stored row,
  and without a tombstone a replay after a delete is indistinguishable from a fresh create.
- **A tombstone that is a permanent veto.** It is the same ordering rule with an exception carved
  into it. Only the creating device holds that id, so a create with a newer capture is not a race,
  it is the same owner saying yes again; a *replayed* create is older by construction and loses.
  The permanent veto would make "delete the wrong highlight, then undo" cost a lost id.
- **Purging tombstones after a window.** No horizon is honest without a number: the device a sweep
  would resurrect from is exactly the one that was offline longer than the window. The cost is a
  row of ~100 bytes per deleted annotation, and a sweep is a later decision with a measurement
  behind it, not a guess in the first one.
- **A `deleted`/`deletedAt` field on `ReaderAnnotation`, so the client sees tombstones.** Then a
  tombstone is an annotation in the type every consumer reads — the panel, the paint slot, the
  drawer — and each of them would need a branch to ignore it. The client learns a deletion the way
  it learns everything else about the library: by reading the list.
- **A `/sync` endpoint that takes a set and returns a set.** The per-object routes already carry
  the ordering they need (`captured_at`, `createdAt`, `deletedAt`), and a bulk route would be a
  second protocol to keep in step with the first on a single-owner library.
- **Not queueing deletes, and treating a failed `DELETE` as the reader's problem.** It is the one
  write with no local cost, and the failure mode is the worst one: the annotation the owner
  removed is still there, on every device, and nothing says so.

**Consequences.**

- A deleted annotation cannot be resurrected by a replay, and the queue that held the create learns
  why (`409`) instead of quietly winning. The residual risk is the clock: both stamps pass the same
  24 h clamp, so a device a day ahead can still beat a delete made today — the same exposure
  ADR-0023 accepted for positions, narrowed rather than hidden.
- The price on the VPS is one nullable column, one partial index, one extra row read per create and
  per delete, and no background job, no new dependency, no new process. Tombstones live in `annot`,
  a table with tens of rows per book; the whole table is a rounding error next to one saved PDF.
- `DELETE` is idempotent now: a second call answers `204` where it answered `404`. An older shell
  treated `404` as "already gone" and hides the row, so it keeps working; the client treats `404`
  the same way for the case that still produces it (an id that never landed).
- Nothing in `src/` changed, and nothing in `app/` learned a new word except the delete queue and
  the `409`: tombstones do not cross the wire.
- Gap 1 stays open for reading, and it says so: an offline open still lists only the creates this
  device is waiting to send.
- **Measured, and by which test.** The server-side guard is
  `server/reader.merge.test.ts`: it replays two devices' queues out of order against one book and
  asserts a single final annotation set and a single position — a create on A, a delete on B and
  A's replayed create (no resurrection, `409`), a delete followed by a re-create with a newer
  stamp (one row, revived), a flush replayed twice (still one row, still `204`), and a refused
  late position answered with the stored row; `server/db.test.ts` migrates a version-6 library and
  proves its rows come out live and the partial index is there. The position half of that file is a
  **guard, not a regression test**: the ordering rule it exercises already held on `main`, so it
  passes with the client repair reverted. The client half is measured against two real browsers:
  `e2e/app.spec.ts`'s *two offline devices converge on one position and one set* puts two contexts
  offline on one saved book, gives each a highlight and a position, reconnects both, and asserts
  the device whose capture lost adopts the stored position and that both drawers list the same two
  ids — remove the adoption from `flushOfflineProgress` and it fails. Still **hand-checked**: the
  *online* refusal path in `flushProgress` (same one-line rule, no browser case), the offline
  delete queue, and a `409` taking a painted card back.

---

## ADR-0041 — A session slides on a budget, and a login failure is a row

**Status** Accepted · 2026-12-08 · narrows ADR-0017, closes the backlog's *Sessions that slide* item

**Context.** ADR-0017 chose a fixed seven-day TTL on purpose: one write per login instead of one
per request on a 1-core box, and one indexed read per protected request. Two consequences were
recorded with it and both hurt in use. A device that is opened every day still asks for the
password on the eighth day, because the row was written once and never moved. And the login
throttle was a `Map`: a restart — a deploy, a crash, a `tsx watch` save — emptied it, so ten
failures per address became zero.

The constraints did not change. The VPS still has one core and 2 GB, SQLite is still the only
store, and the goal recorded in ADR-0017 (no write on the hot path) is the reason a plain sliding
TTL was rejected then. So the renewal needs a budget, and the throttle needs to be durable in the
store that already exists.

**Decision.**

- **A session slides at most once per `SESSION_RENEW_HOURS` (default 24).** `session` gains a
  `renewed_at` column (migration 7, nullable). A lookup is still one indexed read; it selects
  `created_at` and `renewed_at` with the row, and only when
  `now - coalesce(renewed_at, created_at) >= sessionRenewMs` does it issue one `update` that sets
  `expires_at = now + sessionTtlMs` and `renewed_at = now`. A burst of requests on the same day,
  or a page turn every ten seconds, are reads only.
- **The renewed expiry reaches the browser.** `findSession` reports `renewed`, and `requireSession`
  re-sends the cookie with the new `max-age` through `reply.setCookie`, from the same
  `sessionCookieOptions(config)` login uses (`server/auth/cookie.ts`, one description of the
  cookie). The preHandler can set that header because `reply` is the reply going out; the cookie
  value is unchanged, so an in-flight request cannot be logged out by the renewal. `GET
  /api/auth/me` also reports the new `expiresAt`, though the cookie remains the source of truth.
- **Idle still expires.** Renewal happens only on a request. The check `expires_at <= now` runs
  before it, so a session nobody uses dies on schedule and its row is deleted, exactly as before.
- **The throttle is a table.** `login_failure(key, count, reset_at)` (migration 7, indexed on
  `reset_at`) replaces the `Map`. The class keeps its API — `retryAfter` / `fail` / `reset`, the
  injected `now()` — and takes the `Db` in its constructor. `fail` is one upsert: it starts a
  window, extends a live one, or restarts a stale one, so a failure is never a read followed by a
  write another caller could interleave with. `retryAfter` still answers seconds and the route
  still sends `429` with `Retry-After`.
- **The table is swept, not grown.** Every attempt calls `retryAfter` before it authenticates, so
  the sweep rides the read path: a window that closes while nobody is guessing goes on the next
  attempt, and a failure stays one statement. A sweep runs at most once per window, or once per
  1000 failures, and it deletes the rows whose `reset_at` has passed and then the ones closest to
  expiring until the table is back under the cap — dropping a failure only relaxes that address's
  limit, which is the safe direction. So the table holds at most the addresses that failed inside
  the window that is still open, at most twice that cap (2000 rows) between two sweeps however
  large the burst, and a row never outlives the next attempt. A restart is invisible: the same
  rows answer the same `429` with the same remaining seconds.
- **One clock, injected.** `buildApp` accepts `now?: () => number` and hands it to the guard, the
  throttle and `authenticate`. The suite drives eight days and a fifteen-minute window in
  milliseconds; production passes nothing and reads `Date.now`.

**Rejected.**

- **Renew on every request.** The simplest sliding TTL, and the one ADR-0017 rejected: it turns
  every read of a page into a write on a one-core box with a synchronous driver, and it makes the
  session table the busiest writer in the database.
- **Writing the renewal only when the row is close to expiry.** Cheaper still, but it makes the
  write time a function of the TTL, so a session silently stops renewing whenever someone lowers
  the budget, and the "used on day eight" case depends on which day the code looked. A fixed gap
  between renewals is a number you can read off the config.
- **A second cookie as a sliding marker, or signed stateless tokens.** Both move the session out
  of SQLite, which is what makes logout real and password rotation revoke everything (ADR-0017).
  Neither is worth it for one row.
- **Keeping the throttle in a JSON file.** A second failure domain next to SQLite, with its own
  write ordering, its own corruption mode and no index for the prune. The table costs one
  migration.
- **One row per failed attempt, for an audit trail.** It grows with the attack and every read
  becomes a `count(*)` over it. The limit is about the next attempt, not the history.
- **Letting a restart keep resetting the throttle.** The recorded failure was the safe one, but it
  is also free for an attacker who can wait for a deploy; the durability costs one upsert per
  failure, which is a path that only runs when somebody is guessing.

**Consequences.**

- A protected request is one indexed read and, at most once a day, one indexed update. `renewed_at`
  is nullable: every session that predates migration 7 keeps its expiry and starts its budget at
  `created_at`, so nobody is signed out by the upgrade (`server/db.test.ts` migrates a version-6
  library and checks the row).
- `session.expires_at` is the truth, the cookie is its copy, and the two are re-synchronised by the
  renewal response rather than by a client timer.
- **A stolen session cookie lives as long as somebody keeps using it.** Renewal is usage-based, so
  a token an attacker uses daily is extended daily and never expires; an absolute cap on a
  session's total life, or rotating the token on renewal, is what closes that, and both are
  follow-ups rather than part of this change.
- The throttle outlives the process, so the ten-failure budget is per address per window even
  across a deploy. A load-balanced pair would still share it, because it is in the database — the
  single-process assumption in ADR-0017 is no longer load-bearing for this limit.
- `SESSION_RENEW_HOURS` must stay below `SESSION_TTL_HOURS`. It is not enforced: a larger value
  behaves like the old fixed TTL, which is the safe direction, and `.env.example` says so.
- `server/auth.test.ts` proves the shape with an injected clock: a session used on day two and
  again on day eight is still signed in while its untouched twin is gone, a second request inside
  the same day sends no cookie and leaves `expires_at` and `renewed_at` where they were, the
  renewal's whole `Set-Cookie` is asserted on a streamed `206` from `GET /api/books/:id/file`, a
  second `buildApp` over the same database file still answers `429` with `Retry-After` once the
  budget is spent, a closed window is swept by the owner's next sign-in rather than by the next
  failure, and a distributed burst stays under the row cap.

---

## ADR-0042 — A compressed PDF cross-reference is decoded with `node:zlib`, not with a parser

**Status** Accepted · 2026-12-08 · narrows the consequence recorded in ADR-0018, closes the
backlog's *PDF metadata inside object streams* item

**Context.** ADR-0018 read `/Info` by scanning the file text: the last `/Info N G R` in the
trailer, then a literal `N G obj` block. A PDF 1.5 file keeps neither. Its cross-reference is a
stream (`/Type /XRef`), its document info lives inside a Flate-compressed object stream
(`/Type /ObjStm`), and the only `/Info` reference sits in the xref stream's dictionary, pointing at
an object number that has no literal header anywhere. The importer found the reference, failed to
find the object, and fell back to the file name with `needsReview` — safe, honest, and wrong about
a file whose real title was right there. ADR-0018 called "a real PDF parser" the upgrade path;
what the gap actually needed was two decompressions, not a dependency.

**Decision.**

- **Locate the section where `startxref` says**, then follow `/Prev` for at most eight older
  sections, newest rows first. A section that is a classic table contributes only its trailer's
  `/Prev`: its rows point at literal objects the text scan already read, and the existing path
  stays in charge of those files.
- **Decode the rows from `/W` and `/Index`, honouring `/DecodeParms`.** Every row is
  `type, field2, field3`; type 1 is a byte offset, type 2 is an object-stream number plus index,
  type 0 is free. The PNG predictor (`/Predictor 12 /Columns N`) is not optional: pdf.js and most
  writers emit it, and skipping the per-row unfiltering shifts every offset by a byte per row.
- **Inflate the object stream and read one object.** `/N` and `/First` come from the stream's own
  dictionary; the first `/First` bytes are `N` pairs of "object number, offset", and only the pair
  whose number is the one asked for is cut out and handed to the existing `fieldInBlock` reader.
  The depalletising of an entire PDF is not attempted.
- **`node:zlib` only.** `inflateSync` with `maxOutputLength` caps a stream at 8 MB: on a 2 GB VPS a
  decompression bomb is a memory limit, not a parse failure. Any filter other than a lone
  `FlateDecode`, any broken offset, any missing key returns `null`; the fallback path is untouched,
  so a file that yields nothing still imports with its name and `needsReview`.
- **`/Info` before XMP, in both cases.** The xref path slots in *after* the literal scan and
  *before* the XMP fallback. XMP is often what the producing tool wrote at creation while the Info
  dict is what a person edited afterwards, so letting XMP win only for compressed files would make
  the reported title depend on which cross-reference a file happens to use. One precedence rule,
  compressed or not; poppler's `pdfinfo` reads the same way.
- **Only when the whole file was read.** The compressed path needs byte offsets, and the two-window
  read used above 6 MB has none. A large file on this path keeps today's answer rather than a
  wrong one.

**Rejected.**

- **XMP first, then `/Info`.** Cheaper, and it changes which title every already-working file
  reports. It also does nothing for the file in the bug report, which carries no XMP at all.
- **`pdf.js` on the server.** It is vendored for the client (ADR-0021), it expects to run in a
  worker with a canvas-sized memory budget, and shipping it into the import path for two strings
  is a different failure surface on the smallest machine in the system.
- **Scanning every `/Type /ObjStm` for a `/Title`.** It works on the fixture and lies on real
  files: the object streams hold outline items too, and picking the first `/Title` found is how
  ADR-0018's `candidateInfoBlocks` was born. The cross-reference names the one object that is the
  document info; follow it.
- **A general object resolver.** Reading indirect `/Length`, the full `/Prev` object graph and
  cross-reference tables proper is a parser by another name. The narrower read answers the gap,
  and the fallback already covers what it does not answer.

**Consequences.**

- A compressed-xref PDF reports the title and author it actually carries. `server/books.test.ts`
  imports such a fixture twice — once plain, once with an XMP packet that disagrees — and asserts
  the Info values and `needsReview === false`; the uncompressed fixture's assertions are unchanged
  and still pass, which is what pins the precedence rule in both directions.
- The fixture (`buildCompressedPdf` in `server/test/fixtures.ts`) is real bytes: xref stream,
  `/W [1 2 1]`, `/Index`, PNG Up predictor, `/Type /ObjStm` with `/N` and `/First` packing three
  objects — a decoy outline entry with its own `/Title`, the Info dict second, and a third entry —
  because a one-object stream cannot tell a number lookup from "take the only object". Poppler's
  `pdfinfo` reads its title out of that stream, so the suite is not testing the reader against its
  own idea of the format.
- The gap narrows rather than closes: an encrypted PDF, an unusual filter chain, and a file over
  the 6 MB whole-file window still fall back to the file name (recorded in `ARCHITECTURE.md`,
  gap 4). A future fix for large files would have to read the xref stream by range, which is the
  same shape as the client's PDF range loader (ADR-0033) and not this branch. That refusal is now
  a test, not a comment: a third case pads the same fixture past the window with a PDF comment and
  asserts the file name and `needsReview: true`.
- `docs/BACKLOG.md` was renumbered on this branch: closing this item moved *Two devices offline on
  the same book* from 4 to 3, so ADR-0037's "backlog item 4" now points at nothing. That file is
  append-only, so the stale number stays where it was written; read it as *Two devices offline*.


---

## ADR-0043 — A saved book carries its annotated set, and every accepted write keeps it current

**Status** Accepted · 2026-12-01 · closes the reading half of gap 1, narrows ADR-0040's *The
annotation list is still not snapshotted* bullet

**Context.** ADR-0023 and ADR-0040 gave a reading position a snapshot on the device, so an offline
open resumes where it stopped. Annotations got none, and the reason recorded in ADR-0040 was
convergence: two devices on one book agree at the moment the network returns, and that moment is
when the server's list is read. That is true about *agreement* and it does not answer what an
offline open should **draw**. What it drew was `pendingAnnotations(bookId)` — the creates this
device had not managed to send yet. So a reader who had highlighted the book for a year, saved it,
and opened it on a train found a drawer that listed nothing, or listed only the one highlight they
made in the last few minutes. The rows were not lost; they were on the server, which was exactly
the thing that was not there.

ADR-0031 refused to cache `/api/*` because a stale answer can be mistaken for a fresh one. That
rule is about the *library's* answers. What an offline open needs is not the library's answer but
the device's own record of a set it edited itself, and it is drawn only when the library cannot be
asked at all.

**Decision.**

- **The copy is a third object store beside the bytes.** `library-offline` goes to version 2 with
  `annotations`, keyed by book id, holding `{ bookId, savedAt, annotations }`. The upgrade only
  creates the store; `bytes` and `meta` are untouched. Why IndexedDB and not `localStorage`: a row
  carries a CFI capped at 4096 characters, an excerpt and a note at 4000 each
  (`server/reader/routes.ts`), so one well-annotated book is hundreds of kilobytes — and
  `localStorage` already holds the catalogue copy (up to 1000 books) and three queues, where a
  write that does not fit fails silently and takes the shelf with it.
- **Only a saved book has one.** An offline open needs the bytes, so a copy for a book that is not
  on the device has no reader to show it to. `deleteOfflineBook` drops the copy in the same
  transaction that drops the bytes. `rememberAnnotations` therefore writes nothing when the book
  has no `meta` row.
- **Saving reads the list.** `save()` calls `listAnnotations` once, after the bytes land and best
  effort: saving a book is a promise to read it offline, and reading it includes the highlights it
  already has. A list that cannot be read does not fail the save — the bytes are the promise, the
  copy is its detail.
- **The copy is replaced by the server's list on every successful read**, never merged with it.
  The library is the truth for that book and this device's queues are merged at read time, so
  writing them in would double them.
- **Every write the library accepted is mirrored into it**: a create answered `201`, a note patch
  answered `200`, a delete answered `204` or `404`, the flush's own creates and deletes when the
  network returns, and a `409 deleted` removes the row. Without that, the copy would be stale by
  exactly the changes the owner had just made on this device, which is the same lie one screen
  further in.
- **The list the drawer shows is one function**: `mergeAnnotationList(stored, queued, removing)` —
  the library's answer (or the copy when it cannot answer), plus the creates still waiting, minus
  the removals this device has already decided, newest first by `createdAt`. The online read and
  the offline read use it, so the two paths cannot disagree about what a queued delete means.
- **No wire change and no server change.** Tombstones still do not cross the wire (ADR-0040): the
  copy holds live rows because that is what the list route answers with.

**Rejected.**

- **`localStorage`, beside the position.** Simpler to read synchronously and wrong to size: the
  rows are the largest thing the app would put there, and a full store breaks the catalogue copy
  that makes a cold offline boot possible at all.
- **Caching `GET /annotations` in the service worker.** It is what ADR-0031 forbids, and it would
  not work: a cache answers the URL, and the drawer needs the queued create added and the queued
  delete subtracted. The merge has to live where the queues are, which is the app, not the worker.
- **Writing the copy only from the reader's online read.** Then a book saved first and opened for
  the first time on a train still shows an empty drawer — the exact complaint. The save is the
  moment the owner asked for this.
- **Snapshotting every book the device has ever opened**, bounded by count like the catalogue
  copy. The copy of a book whose bytes are not here can never be drawn, so it is a record of a
  promise nobody made; the shelf filter `Offline` and the saved bytes already say which books
  those are.
- **Merging the queues into the copy at write time.** A create that later answers `409`, or a
  delete a `4xx` refuses, would then need a removal path from two places. Copy equal to the
  server's list keeps one owner for each fact.
- **Saying the copy's age in the drawer.** The panel is a sheet component with a specimen, and a
  banner is a visual change that belongs in its own PR with its own specimen; the toasts already
  say when a row is on the device only.
- **A vector clock or a CRDT set.** Rejected in ADR-0040 and still rejected: an id has one writer,
  and the only cross-device question left is whether it exists.

**Consequences.**

- An offline open of a saved book draws the drawer it had at the last read: the highlights, notes
  and bookmarks the owner made in it, with no *Not synced* badge — they are in the library, the
  library is simply unreachable — plus whatever this device is still waiting to send.
- The lie that remains is bounded by the last read: a row another device deleted while this one was
  offline is shown until the network returns, and then it goes without a toast (a `409` only
  reaches the device replaying a create). Drawing nothing was the bigger lie; the copy is never
  presented as fresher than its `savedAt`.
- The device pays one object store sized by the books it saved, dropped with them. The VPS pays
  nothing: no route, no column, no query, no background job.
- Everything written to the copy is best effort. A full disk or a private window costs an offline
  open some rows and never the reader: nothing in the copy can throw into `loadAnnotations`.
- **Measured, and by which test.** `e2e/app.spec.ts` *a saved book opens offline with the
  annotations it already had* highlights a passage online, saves the book, kills the network and
  reboots the shell from the worker: the drawer lists that row with no *Not synced*; a second
  highlight made offline sits beside it with the badge; deleting the first with no network holds
  across a cold offline boot, because the copy lost the row and the queued tombstone is
  subtracted; reconnecting flushes both and leaves one live row under the id the device minted;
  deleting that one online and going offline again leaves the drawer empty. Removing the copy from
  `loadAnnotations` fails it at the first card. ADR-0040's two-device convergence test still passes
  unchanged, and the rest of the offline suite with it.
- Gap 1 keeps its other half only: pdf.js `cmaps/` are still cached on first use rather than at
  save (ADR-0036).

## ADR-0044 — The owner may put their own image on a jacket, and the file's cover stays underneath

**Status** Accepted · 2026-12-01

**Context.** A cover came from exactly one place: the EPUB's own image, extracted at import, or
nothing — in which case `BookCover` drew the generated jacket from a tone and a motif. That is a
good fallback and a poor ceiling: a PDF or an AZW3 has no extracted cover at all (ADR-0019,
narrowed by ADR-0026), an EPUB's cover is sometimes a title page rather than artwork, and a shelf
is a visual object the owner looks at every day. The owner could rename the book and fix its
genres; the one thing on the shelf they could not touch was the picture.

The pieces were already there. `BookCover` takes a `coverSrc` and keeps the generated art behind
it, the `/cover` route serves bytes with an `ETag`, and the dialog that already edits a book is
one form. What was missing was a place to put the owner's bytes, a way to say "this one, not the
file's", and a cache key that can change — the service worker caches a cover forever under one
address on the stated ground that a cover is immutable per book id.

**Decision.**

- **Two cover slots, not one.** Migration 10 adds `custom_cover_path`, `custom_cover_mime` and
  `cover_version`. The image extracted at import stays where it is; the owner's image lives beside
  it, named `covers/<book-hash>-<image-digest>.<ext>`. The cover route answers the owner's image
  when there is one and the file's otherwise, so **removing the image brings the file's cover
  back** — nothing the importer found is ever destroyed by an edit.
- **The image is its own resource.** `PUT /api/books/:id/cover` (multipart, one part) and
  `DELETE /api/books/:id/cover`, both answering `{ book }`, exactly like the PATCH beside them.
  Both are session-guarded and both are online-only: the catalogue is not queued offline, and a
  picture is not the place to invent that.
- **The bytes decide, and they have their own ceiling.** `imageType()` already sniffs JPEG, PNG,
  GIF and WebP for the importer; the route reuses it and a declared `Content-Type` or file name
  is never trusted. `MAX_COVER_MB` (8 by default) is applied as a **per-request** `fileSize`
  limit, so the 200 MB book ceiling never reaches a cover. A non-image is `415
  unsupported_image`, not the importer's `unsupported_format`: the client's sentence differs.
- **The image is applied when it is chosen, not on Save.** The edit dialog's Save keeps meaning
  "these fields, together"; the cover has its own control that uploads at once, shows the picked
  file through a `blob:` URL while the request is in flight, and patches the shelf and the drawer
  with the `book` the answer carries. Cancel then cannot silently discard a picture the owner
  watched appear — the ordinary media-editor contract, and one request instead of a compound one
  where the second half can fail after the first was accepted.
- **The jacket's version is in the URL.** `BookSummary` gains `coverVersion` (0 is the imported
  cover) and `coverCustom` (`hasCover` keeps meaning "there is a jacket" — that fact did not
  change). Every server-side replacement or removal bumps the version, and the client requests
  `/api/books/<id>/cover?v=<version>`; the `ETag` carries it too, so an `If-None-Match` from
  before the replacement is answered `200`, not `304`.
- **The worker's cache-first rule survives by keying on that address.** `public/sw.js` still
  answers a cover from the cache and never from the network when it has it, but a new version is a
  new key — which is the only way a replacement can ever be seen on a controlled page. The entry
  the book no longer asks for is deleted in the same pass, or a library edited often would keep
  every image it ever had.
- **No new component.** The control is `BookCover` (the preview, with the same fallback it always
  had), `Button` and a hidden `<input type="file">` inside `EditBookDialog`; the sheet gains no
  specimen because no visual primitive was added (ADR-0025's order: extend, compose, create).
- **Deleting a book deletes both images**, and a replaced image is unlinked after the new file is
  on disk and the row points at it. The image's own digest makes re-picking the same picture a
  rewrite of one path rather than an orphan.

**Rejected.**

- **Overwriting `cover_path`.** One column, less code, and removing a bad image would have to
  re-extract from the file — cheap for an EPUB, a full render for a PDF (which the importer does
  not do at all) and a MOBI parse for an AZW3. The file's cover is a fact from import; an edit
  should cover it, not erase it.
- **Network-first covers in the worker.** Then every shelf load asks the VPS for sixty images, and
  an offline cover that was saved would stop being served from the cache — the wrong trade in both
  directions. A versioned address costs one string in the wire type.
- **Cropping or downscaling on the server.** The UI already crops with `object-cover`, and any
  real image processing means `sharp` (native, hundreds of MB of build) on a 2 GB VPS. The ceiling
  and the sniff are the server's whole job.
- **Staging the file until Save.** It reads as one gesture and behaves as two writes with no way to
  order them honestly; a cover that uploaded and a title that failed would need a third state in a
  dialog. The cover is a resource, so it gets a resource's verbs.
- **A cover picker component in `src/`.** A file field with a preview is an arrangement of an
  image, a button and an input, not a new control; `Dropzone` stays the importer's, because
  teaching it image formats would put a second contract on one component. If a screen besides the
  edit dialog ever needs one, it earns a component then.
- **Snapshotting the image in `localStorage`.** The cover cache is the worker's (ADR-0031); an
  image is bytes, and bytes in `localStorage` are a quota. An offline cover that was never cached
  falls back to the generated jacket, which is exactly what `BookCover` was built for.

**Consequences.**

- An owner image is at most `MAX_COVER_MB`, four formats, sniffed; the shelf re-renders as soon
  as the answer lands because the URL changed, and a reload proves the version came from SQLite.
- The catalog copy on the device (`localStorage`) now carries the two new fields; a copy written
  before this ADR has neither and reads as version 0 / not custom, which is what an imported cover
  is.
- The worker still never caches `/api/*` except covers, and its cache is still pruned by
  `activate`; the only new rule is that one pathname holds one version.
- **Measured, and by which test.** `server/books.test.ts` *the owner may put their own image on a
  book, and take it back off* uploads a GIF over an imported PNG, reads it back with its `ETag`,
  proves the imported file is still on disk, replaces it (the previous image is gone, the version
  moved), removes it (the file's PNG is answered again) and removes it a second time (no new
  version); *a book the file left bare* covers the no-cover fallback; *a cover must be an image,
  and under its own ceiling* covers `415` and the per-request `413`. `e2e/app.spec.ts` *the owner
  can replace a cover and put the imported jacket back* does it through the real dialog and asserts
  the shelf card, the drawer and the response version, then reloads.

## ADR-0045 — A PDF's cover is page one, painted by the renderer the reader already ships

**Status** Accepted · 2026-12-02

**Context.** ADR-0019 made the generated jacket the fallback and ADR-0026 painted the file's own
cover over it; ADR-0044 gave the owner a way to put an image on a book that had none. That last
one was the stated ceiling for a PDF: `server/import/pdf.ts` answers `cover: null` because a PDF
has no cover *object* — page one is the cover, and the only way to see it is to paint it. Every
file manager on a Linux desktop shows that picture, because a thumbnailer rasterises page one with
poppler. The library showed a lettered rectangle with the book's initials instead, for exactly the
format whose covers are usually the artwork.

The `BACKLOG.md` entry that kept this out said the price was "shipping a renderer to the import
path". That was true while the alternative was a server-side rasteriser: `poppler-utils` on the
VPS, `sharp`/`canvas` in the build, or `pdftoppm` run over whatever an untrusted file contains, on
one core with 2 GB. It stopped being true when the reader landed: ADR-0021 vendored pdf.js under
`public/vendor/foliate-js/`, ADR-0033 taught it to read a PDF by byte range from the authenticated
file route, and ADR-0044 gave the app a place to put an image and a versioned address to serve it
from. The renderer is on the device, in the browser, on the reader's own CPU.

**Decision.**

- **The picture is drawn in the client, and only the picture is new.** `app/lib/pdfCover.ts` opens
  the book over the same range source the reader uses (`openPdfRange`), paints page one into a
  canvas at 640 px wide (900 px tall at most, scale capped at 2), and encodes a JPEG at quality
  0.85. Nothing is added to `server/`: a PDF still imports with `cover: null`, and the importer's
  "scanning, not parsing" rule survives untouched.
- **The bytes land in the slot ADR-0044 already owns.** The JPEG goes through
  `PUT /api/books/:id/cover`, so the file is sniffed, `cover_version` bumps, the shelf and the
  drawer patch from the answer, the worker's cover cache keys on the new address, and **Remove
  image** returns the generated jacket. No third storage slot, no migration, no new route.
- **`coverCustom` stays what it means: "the owner's image".** A painted page is an image the
  owner asked the app to keep, and every control that already acts on that image acts on it
  correctly. A provenance flag ('file' | 'rendered' | 'owner') would buy a caption and cost a
  migration and a wire change; `EditBookDialog` says the picture came from page one with a button
  instead ("Use page 1").
- **Two ways in, one code path.** Importing a PDF with no cover paints page one in the background
  (`LibraryScreen`, silent on failure — the generated jacket is already on screen). The edit
  dialog's **Use page 1** button paints it on demand, which is the only route for a PDF that was
  shelved before this existed; it reuses the dialog's own `chooseCover`, so it is uploaded,
  previewed and announced exactly like an image picked by hand. Renders are chained one at a time
  (`renderPdfCover`), so importing five PDFs does not paint five pages at once.
- **Nothing is downloaded whole.** The render asks for the windows page one needs, through
  `app/lib/reader/range.ts` — the same 64 KiB blocks and the same authenticated `Range` requests as
  the reader (ADR-0033). A 200 MB PDF costs a handful of windows for a thumbnail.
- **A page with nothing on it is refused.** The canvas's sampled luminance is checked for
  variance; a flat page (a blank separator, a scan that failed) returns `null` and the generated
  jacket stays, because uploading a white rectangle is worse than drawing the book's initials.

**Rejected.**

- **`pdftoppm` (or any rasteriser) on the server.** The honest version of the original objection:
  a deployment dependency on the VPS, a subprocess rendering untrusted input as the app user, and
  a CPU bill on one core at import time — for a picture the browser can draw while the upload
  dialog is still open.
- **pdf.js in Node for the import path.** `@napi-rs/canvas` is a native dependency which this
  project's `npm install` on a cheap VPS does not need, and the vendored engine is a browser ES
  module (`globalThis.pdfjsLib`, `document.createElement('canvas')`).
- **Extracting the embedded image stream instead of rendering.** A `/DCTDecode` stream *is* a
  JPEG, and `server/import/pdf.ts` could pull the biggest one on page one in ~60 lines. It works
  for a scanned cover and returns a logo or nothing at all for a vector one — the PDFs whose
  covers matter most, like a typeset title page, are exactly the ones it fails.
- **A third storage slot for "derived" covers.** The file's cover is a fact from import and the
  owner's image is an edit; a painted page is the app doing the edit. Two slots, one meaning each,
  is the model that keeps **Remove image** teachable.
- **Rendering at import on the server, in the upload request.** It would put a canvas render inside
  the one request the client watches with a progress bar, and the browser is already there.
- **A specimen in the sheet.** No visual primitive changes: `BookCover` takes a `coverSrc` and
  always did (ADR-0019). The new control is a `Button` in an existing dialog.

**Consequences.**

- A PDF shows its own artwork, and the space a jacket used to fill with initials is a picture for
  free — no new dependency, no new server code, no new bytes on disk beyond a ~120 KB JPEG per PDF.
- The first PDF import after a cold start downloads pdf.js (~1 MB) and its worker; after that the
  worker's `staleWhileRevalidate` has both, and saving the book warms the same files for offline
  (ADR-0036).
- An AZW3 still gets the generated jacket. A MOBI cover sits in an EXTH record's image index, which
  is a different problem and stays where the backlog puts it.
- A PDF whose page one is a title page now shows that title page, which is what the file says. The
  owner can replace it (ADR-0044) — the feature does not try to guess "artwork" from "first page".
- **Measured, and by which test.** `e2e/app.spec.ts` *a PDF gets its cover from page one* imports a
  real generated PDF through the dialog, waits for `cover?v=1`, fetches that address and asserts a
  `200` of `image/jpeg` over 2 KB, then removes the image from the edit dialog (the drawn jacket,
  no `img` at all — a PDF has no file cover underneath) and presses **Use page 1** to get `v=3`
  through the same path. *a PDF is opened by ranges* waits for the painted cover before it counts
  windows, so its assertion is about the reader. *a saved PDF opens with the network off* deletes
  the pdf.js entries from the caches first, so what it proves is still the save's warming and not
  the import's render.

## ADR-0046 — A search is an index, not a scan; a page's totals are not a join

**Status** Accepted · 2026-12-02

**Context.** ADR-0039 made the shelf a page and left the price of that page in the open: the
header's `count`/`sum` and the genre chips read the whole library, and `q` folded every title,
author and tag **in JavaScript** (`fold` is a registered SQL function), so `fold(b.title) like
'%…%'` could never use an index. Measured under a load test on one pinned core with the library at
3,000 books (`perf/`, and the numbers below): a shelf page cost ~2.3 ms of CPU, a *search* cost
~107 ms, and the chip row scanned 9,000 links into a temp b-tree. On the documented VPS that is the
difference between a shelf that keeps up and a filter box that stalls the reader on every keystroke.

**Decision.**

- **`book_search`: one FTS5 row per book, over the folded text.** Migration 11 creates
  `create virtual table book_search using fts5(title, authors, tags, tags_spaced,
  tokenize = 'trigram')`. The trigram tokenizer is the reason for FTS5 here: it matches a
  *substring*, which is what the client's `includes` means, and it is the only index SQLite ships
  that can answer `%…%`. A stock FTS5 index (unicode61) matches tokens and prefixes — it would have
  changed the query language, not just its speed.
- **What is stored is what a search reads.** The columns hold `fold()`ed text, materialised once:
  title, authors joined with a newline (so a typed phrase cannot match across two authors),
  tags in the file's own spelling, and the same tags with `-` read as a space. Both spellings are
  what the old predicate did — `science-fiction` and `science fiction` are one tag to a reader
  (ADR-0039) — and the client's `searchableText` keeps its copy of that rule.
- **The needle becomes a phrase.** `MATCH '"…"'`, with the one reserved character (`"`) doubled, so
  a space stays part of the substring instead of turning into an AND, and a quote in a title is a
  character. Below three characters a trigram has nothing to match, so the needle falls back to
  `LIKE` over the *same folded columns*: one scan of the index's own rows, still no JavaScript per
  row, and the same answer the old predicate gave (`%` and `_` stay literal, ADR-0039).
- **Triggers, because the index is the schema's promise.** `after insert/update of title/delete`
  on `book` and `after insert/delete` on `book_author` and `book_tag` keep one row per book. The
  cheaper alternative — recompute the row in the repository after each write — was implemented and
  measured first, and it broke a smoke test that writes rows straight into `book`: a book posted
  into the table by anything other than the repository was simply absent from search, which is a
  silent failure. Writing `refreshBookSearch` into the two repository functions would have made
  the index a convention; a trigger makes it a fact. The price is stated below, and it is small.
- **A writer must open the database the app's way.** The triggers call `fold`, an application
  function (ADR-0039), so a connection that writes to `book`, `book_author` or `book_tag` must
  register it — `openDatabase` does. `e2e/app.spec.ts`'s filler seeder used a bare
  `new Database(...)` handle and now uses `openDatabase`; the `sqlite3` CLI would refuse the same
  writes, which is the cost of one folding rule instead of two.
- **The page's totals stop joining.** No filter reads `progress` (the rail returns before the
  totals), so the `left join progress` was a primary-key probe per book on every shelf load. It is
  gone; the count and the bytes are the same numbers.
- **The chip row gets the index it was missing.** `create index book_tag_tag on book_tag(tag_id)`
  turns the genre facet from a scan of every link into twelve `exists` probes.

**Alternatives considered.**

- **A stored `title_folded` column and `LIKE` over it.** Cheaper than folding per row, still O(n)
  per keystroke, and it only fixes the title: authors and tags are separate tables.
- **`unicode61` FTS5 with a prefix query.** Fast, and it changes what a user can type: the shelf
  would stop finding `migrants` in "The Emigrants", which is the behaviour today.
- **Rebuilding the index in the client.** The client already filters its snapshot; but the server's
  answer is what pages, counts and a fresh device read, and a substring over 3,000 books is the
  server's job.
- **An index on `fold(b.title)` (an expression index).** SQLite would need the function to be
  deterministic and the query to use the same expression — `like '%…%'` still cannot use it, so it
  buys nothing without moving to prefix matches.

**Consequences.**

- Search on one core, 3,300 books, 8 clients: **9.3 → 222 req/s, p50 838 → 33 ms**; the same shelf
  page **442 → 684 req/s** (p50 16 → 10 ms); `GET /api/books/:id` is unchanged at 2,395 req/s,
  which is what says the change touched only what it claimed to.
- An import pays for it, in the tail more than the middle: the **median** import of a 1 KB fixture
  went from 1.9 to 3.3 ms and the mean from 4.7 to 11.5 ms (3,300 fixtures, one commit per book:
  the trigram index keeps the writer busier when it checkpoints). A real book spends 30 ms or more
  hashing and parsing before the insert, so the index is a few percent of it — and a shelf page or
  a search pays none of it. The index costs ~0.4 MB per 3,300 books.
- The search contract is unchanged and tested: folding, diacritics, both hyphen spellings, subjects
  and genres, wildcards as literals, a needle under three characters, and — new — that an edit and
  a delete move the index with the book (`server/pages.test.ts`, 95 green).
- What is still O(library) on a shelf load is the header's `count`/`sum` over `book` (~0.2 ms at
  3,000 rows) and the first page's own keyset, which is O(page) by construction.

## ADR-0047 — The annotation list is a page, and the cursor is the order

**Status** Accepted · 2026-12-02

**Context.** `GET /api/books/:id/annotations` answered every live row for a book. That was a
reasonable read of "the reader paints all of them" while a book carried dozens: the drawer is a
scroll, and the client needs every highlight on open. The load test found the shape's ceiling —
24,000 annotations replayed onto a handful of books dropped the route from 3,092 to 1,304 req/s and
turned one answer into megabytes. Measured with 10,000 annotations on one book, on one pinned core:
**2.2 MB and 32–46 ms per request**, every time a device opened the book, and the whole payload was
parsed on the device.

**Decision.**

- **A page, with a keyset cursor over `(created_at, id)`.** Two annotations can share a capture
  time, so the order needs a tiebreaker, and the annotation's own id is the one to name: a
  client-minted v4 UUID is immutable and unique, where the rowid is an internal number `VACUUM`
  renumbers — a cursor outliving one would skip or repeat rows. The comparison is a row value
  (`(created_at, id) < (?, ?)`), which is what lets SQLite *seek*; the `or` form it replaces
  scanned from the top of the book. Migration 12 rebuilds `annot_live` as
  `(book_id, created_at desc, id desc) where deleted_at is null`, and with it a page costs
  0.15 ms whether it is the first or nine thousand rows in — measured before (0.27 → 0.90 ms with
  depth, plus a temp B-tree for the last term of the order) and after.
- **200 by default, 500 at most, and `limit=9999` is a 400.** The page is for the drawer and the
  reader's first paint; an answer nobody bounded is how a single book becomes a memory problem.
  The client asks for the ceiling, so ten thousand annotations are twenty round trips and not
  fifty.
- **The client walks the pages, not the components.** `app/lib/api.ts#listAnnotations` keeps its
  signature (`Promise<ReaderAnnotation[]>`) and loops over `nextCursor`, so `ReaderScreen` and the
  offline copy neither know nor care. Rows are collected in a `Map` by id: a walk that overlaps a
  revival — which moves a capture time, and with it the row's place in the order — still hands the
  reader one row per annotation. A cursor that repeats itself ends the walk: the server never mints
  one, and a loop that cannot terminate must not be discovered in the field.
- **A cursor this server did not mint is a `400`**, exactly as the shelf's is (ADR-0039) — page two
  of an order that does not exist is not an empty page. The cursor carries the book it was minted
  for, so a cursor from another book is a `400` too rather than page two of a different order.
- **Tombstones stay invisible and do not disturb a walk.** The `deleted_at is null` filter is
  unchanged (ADR-0040), so a row deleted between two pages is simply absent from the second: it is
  never resurrected and it never shortens a page with a gap.

**Alternatives considered.**

- **`LIMIT`/`OFFSET` paging.** Simple, and wrong under the one writer this table has: an annotation
  created (or swept by a replay) while a device pages shifts every later offset, so a row is served
  twice or not at all.
- **A hard cap with no cursor** (`limit 500`, silently). Cheapest, and it hides highlights: the
  reader would paint a book's first 500 and not the rest, with nothing on screen to say so.
- **Leaving it unbounded and relying on "nobody has that many".** The queue makes that false: an
  offline device replays creates until it reconnects, and the list is the read side of that queue.

**Consequences.**

- The same 10,000-annotation book answers in **3.2 ms and 44 KB** (200 rows) instead of 32–46 ms
  and 2.2 MB; the device still ends up with all 10,000 rows, fifty bounded answers of 200 (twenty
  at the 500 ceiling the client asks for).
- The wire type gained `nextCursor` on `AnnotationListResponse`, and the route gained `cursor` and
  `limit` — a client that ignores the cursor sees the newest 200, which is what a stale shell gets
  for free rather than a broken screen.
- `server/reader.test.ts` walks 460 annotations including capture-time ties across page boundaries,
  asserts every row appears exactly once, that a tombstone on the page it belonged to neither
  resurrects nor shortens it, and that a malformed cursor, a cursor from another book and a
  too-large limit are all `400`.
## ADR-0048 — A spent login budget admits a probe instead of shutting the door

**Status** Accepted · 2026-12-02

**Context.** ADR-0041 put the login throttle in SQLite and described the failure as the safe one:
"it counts attempts, it never locks the owner out". The code did lock the owner out. The route
asked `retryAfter(key)` **before** authenticating and answered `429` for the rest of the window, so
ten wrong passwords from one address — a phone on a shared carrier NAT, a scanner, a neighbour with
a grudge — kept the right password out for up to fifteen minutes. That is availability of the only
door in the product, decided by someone who is not the owner.

The obvious fix, verifying the password even when the key is blocked, hands an attacker something
else: `scrypt` is the most expensive thing this server does (N=2¹⁵, 32 MiB, ~130 ms of a 1-core
box), and the throttle is what keeps a burst of unauthenticated requests from reaching it. A blocked
key that still pays 130 ms per request is a CPU denial of service with extra steps.

**Decision.**

- **The budget is spent; the door is not shut.** A new `admit(key)` on `LoginThrottle` answers
  `{ admitted: true }` or `{ admitted: false, retryAfter }`. Once the failure count reaches the
  limit, one attempt every **`windowMs / limit`** (90 s with the defaults, never under a second)
  still reaches the password check. A wrong one answers `401` — it was really wrong — and moves the
  probe; a right one clears the row, which is the whole point. Everything in between is a `429`
  whose `Retry-After` is the time to the next probe, so the client's instruction is true rather
  than "come back in fifteen minutes".
- **The cadence is a column, not a timer.** Migration 12 adds `login_failure.probe_at`; the count
  stops at the limit (`min(count + 1, limit)`) so a probe cannot inflate it, and `probe_at` survives
  a restart exactly as the count does. A row written before the migration has `NULL` there and is
  admitted once, which is the behaviour this ADR wants anyway.
- **Nothing else moves.** The key is still the address, the window is still `LOGIN_WINDOW_MINUTES`,
  the table still sweeps itself and stays capped, and a successful login still deletes the row.

**Alternatives considered.**

- **Authenticate first, throttle after.** Removes the lockout and the CPU guard with it: every
  blocked request buys a full scrypt call.
- **An in-memory token bucket for the scrypt calls.** The same effect, and it is the `Map` that
  ADR-0041 replaced precisely because it did not survive a restart; a restart is not supposed to
  refund an attacker.
- **Shortening the window.** It shortens the lockout and the brute-force budget together, and
  fifteen minutes is the documented posture. A cadence is the honest knob.

**Consequences.**

- The owner's worst case is ninety seconds, not fifteen minutes, and it is bounded at any window.
- An attacker's guesses per window roughly double (the ten failures plus ten probes) — one attempt
  every 45 seconds on average, each one 130 ms of the box. A brute force that was already pointless
  against a ten-character password and a 32 MiB KDF stays pointless.
- Tested through the route: a spent budget answers `429` with `Retry-After`, the probe is refused
  before it is due, a wrong probe is `401` and re-arms, a right one is `200` and clears the row, and
  the cadence survives a restart (`server/auth.test.ts`).

---

## ADR-0049 — One container serves both surfaces, and the proxy is the owner's

**Status** Accepted · 2026-12-02

**Context.** The compose shipped two services: `api` (Node, `/api` only) and `web` (unprivileged
nginx serving `dist/` at `/` and `/components`, with `/api` proxied to the API). That split was
honest about the shape of the app, but it made the project ship a reverse proxy, and a reverse
proxy is the one thing a box owner already has: TLS, the domain, HTTP/2 and the real client address
are terminated by whatever runs in front of the container — Nginx Proxy Manager in the maintainer's
own deployment. A second proxy in the compose bought nothing and cost something: an image to build
and pin, a service to keep in step with the API's port, and a hop that had to be configured
(`proxy_request_buffering off`, `X-Forwarded-For`, a 200 MB `client_max_body_size`, an explicit MIME
table where nginx's own had no `.mjs`).

**Decision.**

- **One image, one process, one port.** `dist/` is copied into the runtime stage and Fastify serves
  it: `/` and `/components` from `@fastify/static`, `/api` from the routes that already existed,
  gzip from `@fastify/compress`. Compose publishes `${LIBRARY_PORT}:8787` **on loopback** and nothing
  else; the owner points their proxy at it.
- **`WEB_ROOT` is a config value** (`/app/dist` in the image). `buildApp` mounts the client only when
  `<webRoot>/index.html` exists, so a checkout that never ran `npm run build` — and `npm run dev`,
  where Vite owns the client — answers `/api` only instead of starting with an empty site. In
  production the absence is a boot failure, not a warning: a container whose app 404s must not
  report `healthy`, and the healthcheck probes `/api/health` and `/` for the same reason.
- **The cache policy is one table** (`cacheControlFor` in `server/site.ts`): `no-store` for `/api/…`
  and for any error, `public, max-age=31536000, immutable` for `/assets/` (Vite fingerprints those
  names), a day for `/vendor/` (pinned by commit), `no-cache` for the two shells, the worker, the
  manifest and the icons. It is applied by the instance's `onSend` hook, and the static plugin's own
  `Cache-Control: public, max-age=0` is switched off (`cacheControl: false`) so the table wins.
- **A missing file is the API's JSON 404, never the shell.** nginx's `try_files $uri /index.html` is
  deliberately not reproduced: a typo in an asset path answering `200` with HTML is a script the
  browser tries to parse as JavaScript, and the reader then fails on a file the network calls
  healthy. An unknown path is a 404 for the same reason — the app has no client-side routes.
  `/components` without the slash still redirects (`301`), which is a real user path. Dotfiles are
  refused (`dotfiles: 'deny'`).
- **Compression is Node's, and bounded by type.** `@fastify/compress` gzips what pays for it — HTML,
  JS, CSS, JSON, SVG — with request decompression off because multipart uploads are the one thing
  that must not be touched. Two details the first cut got wrong and the tests now pin: the plugin
  attaches itself **per route when it boots**, so the API's routes boot as a plugin (declared
  directly, the shelf page went out as 16 KiB instead of 1.1 KiB), and its `threshold` only applies
  to a buffered payload — a streamed static file is always compressed, which is why the claim is
  "what pays", not "above 1 KiB".
- **A byte range is never re-encoded.** The book route declares `config: { compress: false }` and no
  book type is in the compression table, so a `Range` stays the ten bytes `Content-Range` names. And
  no static file advertises a range at all (`acceptRanges: false`): nothing here resumes a download,
  and a `206` whose body `compress` had re-encoded would carry a `Content-Range` counted in uncoded
  octets. nginx never compressed a `206`; the first cut did, which is how this was found.
- **The proxy is the only way in, and the compose says so.** `TRUST_PROXY=true` stays (a proxy is
  expected in front, and `X-Forwarded-For` is how the login throttle keys the address), so the
  published port is `127.0.0.1:${LIBRARY_PORT}:8787` and the project network has a stable name
  (`library`) for a proxy container to join. Published on every interface, anyone who reached the
  port could pick their own throttle key with a header — nginx's `$proxy_add_x_forwarded_for` had
  the same hole in kind, and there is no reason to keep it. `COOKIE_SECURE` is the owner's to set
  once their proxy speaks HTTPS; the README carries the Nginx Proxy Manager recipe, in both shapes
  (proxy in a container on the shared network, proxy on the host using loopback).

**Alternatives considered.**

- **Keep nginx as the static tier.** It is what the project had, and it works. It also means the
  compose ships a proxy beside the owner's proxy, two images to build and pin, and a second place
  where cache headers, MIME types and upload limits live.
- **Keep two containers, replace nginx with a Node static server.** Removes nginx, keeps the split —
  and keeps two upstreams for the owner's proxy to know about (`/` on one port, `/api` on another)
  for a separation only the container had. The split was never a load-bearing boundary: it was two
  processes because the API never served the app.
- **No static serving at all: publish only the API and let the proxy serve `dist/`.** The smallest
  image, and the owner's proxy becomes responsible for the MIME table — including the `.mjs` entry
  whose absence silently breaks every book (ADR-0015's patch, ADR-0021's engine). Moving that sharp
  edge out of the repository and into each deployment is how it comes back as a bug report.
- **Brotli instead of gzip.** Better ratio, more CPU on the one core the box has, and the client is
  a single person on the same LAN or a phone. gzip already takes the 72 KB app bundle to 24 KB.
- **Publishing the port on every interface and relying on the proxy to overwrite
  `X-Forwarded-For`.** It does not have to: NPM appends, and a direct client can send its own. An
  address that a client controls is not an identity, and this one is the login throttle's key.

**Consequences.**

- One image (326 MB) and one container: ~30 MB of its 512 MB ceiling at boot, 44 MB after a page
  load, 1.1 s from `docker start` to `Server listening`. `docker compose exec api
  node server/scripts/create-user.js` is unchanged; `docker/nginx.conf` is gone. Measured detail
  lives in `docs/ARCHITECTURE.md`; the numbers are not repeated here.
- gzip now costs the same core the API runs on — 0.60 ms for a 16 KB shelf page, and the static path
  roughly halves in requests per second when the client asks for it. One person reading a book is
  nowhere near that, and the alternative (a proxy tier with its own CPU budget) is the thing this
  ADR removes.
- The MIME table is `mime`'s (behind `@fastify/static`), which does map `.mjs` to
  `application/javascript`. Pinned twice: `server/site.test.ts` (unit) and `scripts/docker-smoke.sh`
  (over HTTP against the built image, which also checks the 404 that must not be the shell, the gzip
  encoding, and that a static `Range` is ignored while a book's range carries no encoding).
- The numbers in `docs/ARCHITECTURE.md` were measured through the retired nginx tier. They are
  labelled as such rather than deleted: the API's cost per request is unchanged, the per-second
  figures are a floor now.
- `perf/` lost its `web` memory and CPU arguments (`run-phase.sh` takes `<mem> <cpus>`), its scripts
  default to `:8787`, and its `ab` lines name the gzip variant so the figures above can be
  reproduced.
- **An existing deployment has to be upgraded on purpose.** `docker compose up` does not remove a
  service that vanished from the file: their `web` stays as an orphan holding 8080 and serving the
  old client, and a `.env` carrying `LIBRARY_PORT=8080` collides with it. The README says
  `docker compose down --remove-orphans`, repoint the proxy, and drop `WEB_MEMORY`/`WEB_CPUS`.

---

## ADR-0050 — The desktop app is a window over the server, not a second copy

**Status** Accepted · 2026-12-06

The runtime underneath this decision is Electron (ADR-0051); everything it says about the product
still holds.

**Context.** The library is already installable: a manifest, a worker that precaches the shell and
the engine, and per-book offline copies in IndexedDB (ADR-0031, ADR-0036, ADR-0043). What a
browser cannot give the owner is an *app* — a window that is the library, its own icon in the menu,
a native menu bar for the things a webview has no UI for, and no tab strip or address bar to fall
out of. The request was Tauri; the question behind it is what the binary should **be**, because
every answer that keeps books locally forks the data model. The capture-time merge for positions
(ADR-0023), the client-minted annotation id (ADR-0037), the tombstone that refuses a replayed
delete (ADR-0040), the content-addressed store and the import pipeline all assume one library on
one server, and a second copy that never syncs is not a feature but a fork.

**Decision.** `src-tauri/` is a Tauri 2 shell, and the library window is the owner's own origin.

- **One origin is the whole of the app's state.** `LIBRARY_URL`, else `desktop.json` in the
  platform config directory: `{"version":1,"server":"https://…"}`. It is validated in Rust before
  a window exists — http or https only, no userinfo, no query, no fragment, and **the origin
  root**, because the client asks for absolute `/api/…` paths and the worker claims `/`; a library
  under a sub-path would load and then fail every request. A bare host is read as `https://`, and
  `host:port` is told apart from a scheme by a numeric path and a host-shaped name
  (`localhost:8787` is not the scheme `localhost`; `mailto:1234` is not a host). The save is
  written beside the file, synced and renamed, so neither a crash nor a power cut can cost the
  owner the only thing the app remembers.
- **The setup window is the shell's own screen.** `desktop/` is a small React screen built by
  `vite.desktop.config.ts` into `dist-desktop/`, embedded in the binary, drawn from the components
  and tokens the rest of the app uses (`Wordmark`, `Button`, `TextField`, `Alert`, `Collapsible`) —
  which is why `check:tokens` scans `desktop/` and `tailwind.config.js` includes it. It asks Rust
  to probe `<origin>/api/health`: no CORS, and no cookie juggling, because the probe is not the
  session. A server that does not answer like a library is a **warning the owner can override**,
  not a wall: a saved book should still open while the server is down.
- **The library window is remote content, and Tauri knows it.** Tauri 2 refuses the IPC of a remote
  origin unless a capability names it, and `capabilities/default.json` names only the setup window.
  The page loaded from the server therefore has no command, no filesystem and no shell. That
  frontier is the reason for this shape, not a detail of it.
- **Two policies keep it a window and not a tab.** A navigation inside the origin replaces the
  document; any other http(s) or `mailto:` address is handed to the system browser, once per three
  seconds, and the reader stays where it is — `decide` also runs for subframe loads, and a page with
  three cross-origin iframes would otherwise open three browsers. `blob:` and `data:` pass because
  that is how the engine is handed a chapter (ADR-0021); `about:` is ours; every other scheme is
  refused. The address is read from state at decision time, never captured when the window is built:
  the window is reused when the owner changes server, and a frozen copy would veto the navigation
  that change exists to perform. A new window is denied and opened externally. A download is
  accepted into the platform's download directory under **the last path component** of the name the
  server's `Content-Disposition` suggested — that name is the server's choice of a path on this
  machine, and `..` in it would otherwise walk out of the download directory — with wry's `(n)`
  convention for a name already taken.
- **The menu is the part a webview cannot do.** Reload, reload from the server, zoom in / out /
  actual size (the webview's own zoom, not the reader's type size), toggle full screen, change
  server, open in browser, quit. The zoom is kept in the shell and re-applied whenever a window is
  created or navigated, or the menu's number would stop being true. Window size and place persist
  (`tauri-plugin-window-state`); the zoom does not, because it is the one preference the shell keeps
  in memory. A second launch focuses the window the first one has, instead of opening another reader
  against the same session.
- **Linux only.** `deb` and `appimage`, icons drawn from the same palette source as the PWA
  (`public/icons`, `npx tauri icon`). No macOS or Windows targets in this repository yet.

**Alternatives considered.**

- **Electron.** The default answer, and the one that costs most: a second Chromium to patch, ~100 MB
  of runtime, and an IPC surface with a decade of foot-guns. The webview this app needs is already
  on the box.
- **Bundle the Node server as a sidecar and keep the library locally.** Truly offline, and it
  contradicts the product: two libraries, one on the VPS and one on the desktop, that never
  converge — everything ADR-0040 exists to make true stops being true. It also ships ~80 MB of
  Node plus a native SQLite build per platform, and a second server to upgrade in lockstep.
- **Serve `dist/` from `tauri://` and call the API cross-origin.** It looks tidier and is worse:
  the session cookie becomes cross-site (`SameSite=None; Secure`, so http on a LAN box stops
  working), the server grows a CORS policy and an absolute API base, and the client grows a
  build-time setting the deployment does not have. The server does not have to change at all if
  the origin *is* the app.
- **A wrapper with no policy: a `url` in the config, nothing else.** That is a browser tab with
  fewer controls: a link to a publisher's site strands the session in a chrome-less window, a
  download does nothing visible, and there is no way back to the shelf.
- **Drive it with `tauri-driver` in CI.** Needs `WebKitWebDriver` on the runner and a display; the
  suite would prove less than `e2e/desktop.ts` does for a fraction of the setup — see below.

**Consequences.**

- What is verified, and how: `e2e/desktop.ts` seeds a throwaway library, starts the real API,
  launches the built binary with `LIBRARY_URL`, and asserts that the server saw `GET /` and
  `GET /api/auth/me` (only the app's JavaScript asks for the second) and that a window titled after
  the origin exists. The first-run flow was walked on a real display: the address typed into the
  setup window writes `desktop.json`, probes `/api/health`, closes itself and opens the library
  window, which then signs in against the server and draws the shelf. `cargo test` covers the
  address rules and the config file without a display.
- The app's profile is its own (`~/.local/share/dev.library.desktop`): session cookie, worker cache
  and WebKit data live there, not in the browser's. Signing in twice is correct — two clients of
  one library. For the same reason the setup screen and the shelf do not share a theme: they are two
  origins, so `localStorage` is two stores, and the first-run screen follows the system until the
  library itself is opened. It also loads no webfont — there is no server to ask yet — so it renders
  the app's frame in the fallback stack, which is why it borrows `LoginScreen`'s frame rather than
  inventing one.
- A wrong address is recoverable (menu → *Change server…*, `Ctrl+Shift+S`). A **dead** server is
  not: wry reports no failed load, so WebKitGTK paints its own error page and the menu is the way
  out (gap 8).
- HTTPS is the owner's, as everywhere else (ADR-0049): both the probe and the webview refuse an
  untrusted certificate. The fix is a real certificate, not a flag.
- The shell's screen is a second bundle to keep in step: `npm run desktop:assets` builds it, and
  `npm run build` deliberately does not, because the deployment's `dist/` must not grow a page no
  server serves.
- No sandbox beyond the webview's own: the app defines three commands (read the state, probe,
  connect) and exposes none of them to the page it displays. `open` (the system browser) is called
  from Rust on a policy decision, never invoked from the DOM.

---

## ADR-0051 — The desktop shell is Electron, and the product decision is ADR-0050's

**Status** Accepted · 2026-12-06

**Context.** ADR-0050 decided what the desktop app *is*: a window over the owner's server, one
origin of state, a first-run screen of its own, a native menu, Linux bundles. It also decided the
runtime — Tauri 2 on WebKitGTK — for the reason that webview is already on the box. The request
that followed was for Electron instead, and the argument for it is not a feature of either: a
shell written in Rust is a second toolchain this repository keeps in step (a `cargo` build, a
`wry` version, a WebKitGTK minor release that renders differently from the Chromium the rest of
the app is tested in), beside a TypeScript codebase that already ships a client, a server and a
test suite. What the app does is not in question; how it runs is.

**Decision.** The shell is Electron 45, packaged by electron-builder 26, and every behaviour
ADR-0050 decided stands untouched.

- **What survives, because it was never about Tauri.** The address is the whole of the shell's
  state: `LIBRARY_URL`, else `desktop.json` — http/https only, no userinfo, no query, no fragment, the origin root, a
  bare host read as `https://`, `host:port` told apart from a scheme by a numeric path and a
  host-shaped name. The probe of `<origin>/api/health` before a window opens, and a server that
  does not answer like a library as a warning the owner may override. The library window as
  **remote content**, the navigation and download policies, the single-instance lock, the menu and
  its accelerators, the two windows' sizes, the title taken from the hostname and defended against
  the page's own `<title>`. The setup screen stays a separate Vite build (`desktop/`,
  `dist-desktop/`) that the deployment's `dist/` never gains. Linux only: `deb` and `AppImage`.
- **What changed is the runtime, and it is written in the language the repository is written in.**
  `electron/` is TypeScript, bundled by esbuild to CommonJS (`dist-electron/main.cjs`,
  `dist-electron/preload.cjs`) the way `server/` is bundled, and `package.json` points `main` at
  it. The rules — the address parser and the config file, the probe, the navigation and download
  policies, the `app://` asset table — take no Electron import, so a display is not needed to
  check any of them.
- **The security frontier is a missing preload, not a capabilities file.** Tauri refused a remote
  origin's IPC because no capability named it; here the library window gets **no preload at all**,
  `nodeIntegration` off, `contextIsolation` on, `sandbox: true`, every permission request *and*
  permission check denied, `<webview>` prevented, and devTools only in an unpackaged run. There is
  nothing on the other end to call: a page talked into invoking a channel finds no
  `libraryDesktop`. Three channels exist — `desktop:state`, `desktop:probe`, `desktop:connect` —
  answered as a `DesktopReply` rather than thrown, so the sentence reaches the screen without
  Electron's "Error invoking remote method" prefix, and the handler refuses any sender that is not
  the setup window's `webContents`.
- **The setup page has a real origin, and its policy arrives as a header.**
  `app://library/index.html` is served by a privileged scheme (standard, secure, fetchable, CORS
  off) out of `dist-desktop/` inside the app, with `Content-Security-Policy` as a response header
  and `X-Content-Type-Options: nosniff` beside it; `assets.ts` refuses `..`, absolute paths and an
  unknown MIME. A `file://` page would have been an origin with no policy at all, and a `<meta>`
  tag is a policy the page it constrains can talk around. This replaces `tauri://` plus the CSP in
  `tauri.conf.json`.
- **What was ported verbatim.** `config.rs`'s address table, `lib.rs`'s probe (`/api/health`, 6 s,
  a redirect reported rather than followed, a 64 KiB body cap) and `window.rs`'s policy table, the
  sentences a refusal prints (they are UI copy), the menu labels and their accelerators, and the
  `(n)` convention for a download name already taken — one case per assertion, now `node:test`:
  41 tests across `config.test.ts`, `probe.test.ts`, `policy.test.ts` and `assets.test.ts`. Those
  assertions were the acceptance criteria for ADR-0050, and keeping them case for case is what
  makes the swap reviewable.

**Alternatives considered.**

- **Keep Tauri.** It works, its window was verified, and a webview the distribution already
  installs is smaller than a bundled Chromium. Rejected by the request: it leaves a second
  toolchain and a second rendering engine to keep in step, which is the cost this change exists to
  remove.
- **Electron with the Node server bundled as a sidecar.** Truly offline, and it still contradicts
  ADR-0050's product decision: two libraries that never converge, ~80 MB of Node and a native
  SQLite build per platform on top of the Chromium already being shipped, and a second server to
  upgrade in lockstep. Changing the runtime is a technical decision; this would have been a new
  product.
- **electron-forge, `electron-store`, `electron-window-state`, a state library.** Each is a
  dependency for a file this app already writes in twenty lines (`desktop.json`, `window.json`) —
  and a schema to migrate in a place where one file is the whole state.

**Consequences.**

- **A Chromium to patch.** The shell now ships its own rendering engine, so a bug in how it loads
  a remote document or hands a chapter to the paginator is a bug this repository carries, not one
  a distribution fixes. The compensation is real: the window and the browser the app is tested in
  are the same engine, so the smoke suite's Chromium is evidence about the shell.
- **~100 MB installers**, where the deb depended on a WebKitGTK the owner's desktop already had.
  That is the price of the decision, it is paid once per machine, and nothing else in the app gets
  larger.
- **An IPC surface exactly three channels wide.** It has to stay that wide: a fourth channel is a
  new capability on the only bridge the shell has, and giving the preload to the library window
  hands the owner's server the first three. The rule is written in `AGENTS.md` so that widening it
  is a decision rather than a patch.
- **The failure path is still the shell's own work.** Electron does report a failed load —
  `loadURL`'s promise rejects and the main process logs `[library] could not load …` — but nothing
  is drawn from it, so a dead address still leaves the engine's error page and the menu as the way
  out (gap 8).
- **The app's profile moved.** `desktop.json`, `window.json` and Chromium's own data live in
  `~/.config/Library`, one directory, because Electron's `userData` is also where a session cookie
  and a worker cache go. An owner of the Tauri build types the address once more: there is no
  migration for one string, and writing one would mean reading another app's directory.
- **What is verified, and how.** `npm run desktop:check` typechecks the shell and runs the four
  tables with no display; `e2e/desktop.ts` seeds a throwaway library, starts the real API,
  launches the bundled app with `LIBRARY_URL`, and asserts that the server saw `GET /` and
  `GET /api/auth/me` and that a window titled after the origin exists (`xwininfo` reads it back).
  CI runs that under `xvfb-run`: a window that opens on a display with no monitor is the closest
  thing to a real one that a runner has.

---

## ADR-0052 — A cover is stored at the size it is drawn at, not at the size it arrived

**Status** Accepted · 2026-12-06

**Context.** A reader reported that jackets in the desktop app render "raro, con píxeles como
muertos": the engraving dissolving into speckle and the title stepping into hard blocks. It was
reproduced in this repository's own Electron, and the cover is not at fault — the pipeline is.

The shelf packs covers between 138 and 166 px tall (`src/components/Shelf.tsx`), so a 2/3 jacket is
painted at most ~110 CSS px wide, ~220 device px on a 2× screen. The server served whatever the file
carried: 636×900, 1000×1238, 1326×1920, and in the worst case here a **2100×2756 PNG of 2.3 MB** —
a ~19× reduction, for every book on every render.

Handed that, Chromium on a box with no usable GPU (`app.getGPUFeatureStatus()`:
`gpu_compositing: disabled_software`, `rasterization: disabled_software`, `webgl: disabled_off`, on
NVIDIA where Mesa cannot open `dri_gbm.so`) takes its software raster path, which does not mipmap an
extreme downscale: it samples point-wise. Measured, on the same machine, the same file at 116×185:

| Variant | Painted |
| --- | --- |
| the PNG at 2100 px, Electron | point-sampled — the reported artifact |
| the PNG at 2100 px, headful Chromium | point-sampled (so it was never Electron's bug) |
| the PNG at 2100 px, headless Chromium | smooth |
| re-encoded at 640 / 1000 / 1400 px | smooth |
| `image-rendering: high-quality` at 2100 px | still point-sampled |
| `app.disableHardwareAcceleration()` | smooth |

The artifact follows the **source's pixel count**, not the displayed size: 1400 px is fine, 2100 is
not. And the jackets that "looked fine" to the reader were exactly the smaller ones.

**Decision.** The cover is capped where it is written, never where it is painted:
`server/import/cover.ts` scales any jacket whose longest edge exceeds `COVER_MAX_EDGE` (1200 px) down
to fit, flattens transparency onto white paper and encodes JPEG q88, chroma 4:4:4, after an unsharp
mask of σ 0.5. It is applied at both write paths — the import (`POST /api/books`) and the owner's own
picture (`PUT /api/books/:id/cover`) — so one rule holds for every cover the library holds. `sharp`
is the dependency: libvips, the same encoder `pdf.js` output already passes through on the client,
and the alpine image installs its musl build from the lockfile unchanged.

The three numbers were measured at 116×185 on two jackets — one text on flat colour, one watercolour
illustration — because the first pass (q82, 4:2:0, no mask) was noticeably soft:

| Encoding | Bytes (2100 px jacket) | At 116 px |
| --- | --- | --- |
| q82, 4:2:0 | 147 kB | title edges muddy — chroma subsampling greys white letters on red |
| q88, 4:4:4 | 215 kB | clean edges, still a little soft from the downscale |
| q88, 4:4:4, unsharp σ 0.5 | 233 kB | crisp title, no halo on the illustration |
| q88, 4:4:4, unsharp σ 0.7 | 266 kB | ring bites the watercolour's hairline strokes |

The cap is deliberately generous — 7× the largest draw at a device pixel ratio of two, so the shelf,
the drawer, the preview and a zoomed window all stay sharp. It exists to keep the browser out of its
worst case; 640 px (the size `app/lib/pdfCover.ts` paints a PDF's page one at) would also work and
would be visibly soft in a zoomed window.

**How it stays fixed.** A cap is a number somebody can raise, so the promise is held by tests and
not by the constant. `e2e/cover-fixtures.ts` draws twenty-four fictional jackets — 2100×2756,
4000×6000, 2500×2500, a 13:1 banner, a 1:13 strip, 1201×1801, exactly 1200×1800, 600×900, 12×12,
1×1, two PDFs whose jacket the owner uploads, two AZW3s with none — and paints every one of them
with the component that ships.

- `e2e/covers.spec.ts` does it in Chromium on the shelf at desktop 1280×900 (dpr 1 and 2) and at a
  390×844 phone (dpr 3), and in the drawer at 112×168: 72 painted jackets. Per jacket it asserts
  that the served image is never wider than **1200 px** — written as a literal, not read from the
  constant, so raising the cap is a red test instead of a silent one — that its response is under
  400 kB, and that the painted pixels stay within MAE 10 of an ideal Lanczos resample of the *bytes
  the server sent*, with no more than 8 % of channels off by 40.
- `e2e/desktop-covers.ts` runs the same matrix inside the bundled Electron app, at its 1180×794
  window and again at 420×900, which is where the compositor is software and the artifact is real:
  `gpu_compositing: disabled_software`. That is where the thresholds were measured.
- `server/cover.test.ts` holds the cheap half for every client, including one that does not exist
  yet: thirteen shapes through `fitCover`, each inside the cap, in shape, never enlarged, and still
  a decodable image.

Both layers were made to fail on purpose before being trusted. With `COVER_MAX_EDGE` raised to
4000 px, `desktop:covers` reports the real jacket at **MAE 86 with 70 % of channels off by 40**, and
`covers.spec.ts` names every jacket over the promise; with the cap at 1200 both are green, the
synthetic matrix landing at MAE 0.0–7.8 and at most 7.4 % blocked in the shell, on the jackets the
metric applies to — the worst of it a hard-edged bar chart reduced 13×, where two correct filters
place an edge a pixel apart, and a photograph is far kinder, which is the whole point of the fix.
The 13:1 banner is the one case left out: it is *enlarged* 1.5× by the box, so comparing it with any
ideal resample measures the browser's upscale filter rather than the cap, and only its envelope is
asserted.

**What the fixture deliberately does not have.** An earlier version put a 1-px stripe band on every
jacket, on the theory that a filtered downscale must average it to grey while a point sampler turns
it into blocks. It was removed: once the shelf paints it, that band *is* at Nyquist, so two correct
filters disagree by 10–17 MAE on phase alone — the same order as the damage being looked for — and
an unsharp mask on a barely-resampled file turns it into moiré on top (measured 51 stripe spread on
a 777×1333 jacket capped to 699×1200). A sub-pixel checkerboard was tried and behaved the same way.
The matrix therefore holds coarse artwork, where fidelity is a property of the pipeline, and the
fine-detail case is the real book measured above.

What none of this can do is reproduce the failure in a browser with a usable GPU: there the raw
2100 px jacket was mipmapped correctly and looked fine, which is why the report arrived as "only in
the desktop app". So the pixel half of the guarantee lives in the Electron run — a CI runner has no
GPU either — and the web half carries the envelope and the fidelity check for all three ratios.

**Consequences.**

- **The original jacket is not kept.** One cover per book, as before: no derived file, no schema
  column, no second route. Re-importing the same EPUB rewrites the same capped file, and an owner
  who wants a different picture uploads one — that path is capped too.
- **A cover already inside the cap is stored byte for byte**, which is most of them: the cap costs
  nothing in quality for a normal 1000×1238 jacket, and it is a no-op for the decoded bytes.
- **A policy change reaches the shelf already there** through
  `npm run covers:cap -- --force`, which remakes every cover rather than only the oversized ones.
  It is a generation of JPEG loss, so it is for an encoder change, not a routine.
- **Two megabytes leave the transfer.** The DDIA jacket alone went from 2.3 MB to ~120 KB, which on a
  1-core VPS serving a shelf of twenty covers is the difference between a page and a download.
- **The decoder is a boundary.** A file whose image does not decode is kept as it arrived — a
  corrupt jacket is not a reason to refuse a book, and the shelf shows what it always showed.
- **`sharp` is native, and that is a deployment fact now.** It joins `better-sqlite3` as a package
  whose prebuilt binary the image's libc selects; the deps stage already carries the toolchain, and
  `npm ci` on `node:22-alpine` installs `@img/sharp-linuxmusl-x64` from the lockfile (checked).
- **What is not fixed.** The GPU blocklist on this machine is the environment's, not the app's: with
  a real GPU the browser would have mipmapped 2100 px correctly and nobody would have seen this. The
  cap is the fix that holds either way, in the desktop shell and in a phone's browser.

## ADR-0053 — A jacket is drawn at the size it is read, and served at the size it is drawn

**Status** Accepted · 2026-12-07

**Context.** A reader reported that jackets in the app "no tienen la calidad" of the sheet. Measured
on their own screen: `xrandr` reports `HDMI-0 1920x1080+0+0` and
`org.gnome.desktop.interface text-scaling-factor` is `1.0` — a device pixel ratio of **one**. The
shelf packed covers 138–166 px tall (`src/components/Shelf.tsx`), so a 2/3 jacket was painted
**92–110 CSS px wide**, and on that screen 92–110 *device* px. The files behind them are 584–1200 px
wide (ADR-0052 caps them there). Every paint therefore asked the compositor to throw away eight to
eleven tenths of the picture.

The pipeline was not the fault, which had to be established before changing it. Painting the
library's nine real jackets in Chromium at dpr 1 and comparing each with an ideal Lanczos resample
of the same bytes (`e2e/cover-fixtures.ts`'s measurement) gives MAE 0.4–5.2 with at most 3.0 % of
channels off by 40 — the browser filtered correctly. There was simply very little jacket: a title
that occupies a twentieth of a cover's height is four pixels tall in a 110 px box.

Two things were wrong, and only one of them was visible.

1. **The box.** 110 px is a thumbnail, not a jacket: the sheet's own specimens show a cover's
   typography, and the shelf showed a colour with an implication of text on it.
2. **The bytes.** The whole stored jacket crossed the wire for every box on the page: the nine real
   jackets are **1158 kB** as stored, for a first paint that draws each of them 117–141 px wide.
   ADR-0052 already cut the worst case (2.3 MB → 120 kB); the ordinary case was still a download for
   a phone on mobile data and for a 1-core VPS.

**Decision.** Two moves, together, because each is half an answer.

**1. The shelf gives the jacket room.** `heights` goes from `[144, 160, 138, 154, 166, 142, 150,
158]` to `[184, 204, 176, 196, 212, 181, 191, 202]` — 176–212 px tall, so a 2/3 jacket is
**117–141 CSS px wide**, 28 % more than before, at every device pixel ratio. The stagger that makes
the rail read as objects is kept, the plank and the packing are untouched, and the drawer moves
112 → 128 px so a detail panel is not narrower than the shelf it opens from. The cost is density: at
1280 px of shelf the row holds eight jackets instead of ten, and a phone holds two instead of three.
A jacket is the one picture this interface draws; it is drawn to be read.

**2. The jacket is delivered at the size it is painted.** `GET /api/books/:id/cover` accepts `?w=`
with one of `COVER_WIDTHS = [128, 192, 320, 448]` (`shared/books.ts`), and answers the stored jacket
rendered at that width: Lanczos3, flattened onto paper, JPEG q88, chroma 4:4:4 — the encoder
ADR-0052 measured — by `renderCover()` in `server/import/cover.ts`. Never enlarged: a jacket
narrower than the rung asked for is returned byte for byte, and one that does not decode is not an
error (the route answers the stored file, as before). `server/catalogue/rendition.ts` memoises what
it has rendered — bounded at 128 entries, keyed by the jacket's tag *and* width, never written to
disk — and every width carries its own `ETag` (`"<hash>-cover-<version>-w192"`): the 192 px rung and
the 1200 px file are the same book and the same version, and a `304` must only ever answer for bytes
the client already holds.

The client builds the ladder into `srcSet` and the box into `sizes`: `Shelf` already computes the
width of each jacket to pack its rows, so it is the one component that can say how wide it draws;
the drawer says `128px` and the edit form `80px`. The browser then picks the rung its screen needs —
128 or 192 on a 1× display, 320 at 2×, 448 at 3× — and the furthest rung is 1.4× the box it is
painted into, so the compositor's own reduction is never more than a footnote. The sheet passes
neither prop: its jackets are SVG data URIs, which have no ladder and need none.

**What this does not claim.** A rendition does not put more detail on screen than the box can hold.
At dpr 1 the box is 117–141 device px, and an ideal resample of the stored bytes scored MAE 0.4–5.2
already; no server-side step can beat that. What the ladder buys is measured and narrower: the
paint stays faithful (MAE 3.6–9.8 on the same nine jackets, the floor being the sub-pixel placement
of a same-size image rather than a loss of detail — `measureCover` searches one device pixel), the
compositor is never handed a ratio that a software raster path can point-sample (ADR-0052), and the
wire carries a fraction of the file:

| The nine real jackets | Bytes |
| --- | --- |
| as stored (584–1200 px) | 1158 kB |
| `?w=128`, what a 1× shelf asks for | 73 kB |
| `?w=192` | 141 kB |
| `?w=320` | 313 kB |
| `?w=448` | 529 kB |

The shelf the reporter is looking at goes from ~1.2 MB of covers to ~100 kB — the 128 and 192 rungs,
mixed — which on a 1-core VPS serving the first paint of a twenty-book library is the difference
ADR-0052 was arguing about, one order of magnitude further out. The browser's own cache
(`private, max-age=86400`) is what makes it a once-per-day cost; the memo makes it once per server
restart.

**How it stays fixed.**

- `server/cover.test.ts` holds the pure half: a rendition is exactly the rung's width and keeps the
  jacket's shape; every rung renders, smallest to largest; a jacket narrower than the rung is *the
  same buffer* (proven by identity, not by size); an image that does not decode has no rendition; and
  the ladder is closed — `0`, `200`, `449`, `-192`, `1.5` are not widths.
- `server/books.test.ts` holds the route: every rung answers `image/jpeg` at its width from a PNG
  jacket, `/api/books/:id/cover` still answers the stored PNG untouched, the tags of the file and of
  each rung are all distinct, a stale tag gets `200` and only the right one gets `304`, and
  `?w=200`, `?w=449`, `?w=192.5` are `400 invalid_request`.
- `e2e/covers.spec.ts` changed where it had to. `naturalWidth` can no longer stand in for the served
  size: under `srcSet` the DOM reports the intrinsic size *density-corrected*, so a 1×1 jacket
  painted into a 122 px box reports `0` — measured — which is also what a jacket that never arrived
  reports, and that ambiguity had already broken the wait for the image to load. The suite now reads
  `currentSrc`, fetches the bytes the browser actually chose, and asserts three things instead of
  one: the stored file is inside ADR-0052's cap, the rung asked for is on the ladder and no more
  than 2× the device pixels the box paints, and the paint is faithful to *the rendition* (comparing
  a 448 px rendition with a Lanczos of the 1200 px file would measure the ladder, not the paint).
  The `load` wait is `decode()`, which answers the question `naturalWidth > 0` only pretended to.

Both layers were made to fail on purpose before being trusted: dropping `coverSrcSet` from the
shelf turns every jacket into a no-width request and `covers.spec.ts` names all of them; and with the
ladder in place, asking `?w=448` at dpr 1 trips the 2× rule on every jacket.

**Consequences.**

- **No schema, no second file, no worker change.** A rendition is a derivative of a file that stays
  on disk: it dies with the server, is never written, and `/api/*` is still never cached by the
  service worker (ADR-0031). A book deleted today leaves nothing behind.
- **A client that asks for no width gets exactly what it used to**: the stored file, its own type
  and its own tag. `e2e/covers.ts`, the desktop matrix, the PDF cover upload and any script that
  ever fetched `/api/books/:id/cover` are unaffected.
- **The ladder is a contract and lives in `shared/`**, so the server's validation, the client's
  `srcSet` and the test that fetches what the browser chose cannot drift apart. Raising it is one
  edit in one file — plus, deliberately, the ADR that promised it.
- **`sizes` is the fragile half.** `BookCover` takes the ladder and the box from its caller, so a box
  that draws a jacket without passing them gets the stored file again — the 1200 px reduction this
  ADR exists to avoid — and nothing throws. `covers.spec.ts`'s "asked for the jacket without a width"
  is what catches it, verified by removing the prop and watching all twenty-two jackets be named.
- **The drawer is 128 px, not 112**, so the detail panel and the shelf share a rung instead of
  straddling one. The edit form stays at 80 px: it is a form control, not a reading surface.

## ADR-0054 — A release is a tag: `release.yml` packages what CI already proved

**Status** Accepted · 2026-12-10

**Context.** The first release (v0.1.0) was cut by hand: `npm run desktop:check`, a clean
`dist-packages/`, `npm run desktop:build`, `sha256sum *.deb *.AppImage > SHA256SUMS`, an annotated
tag, and `gh release create` with the three files. It worked — the deb carried
`Package: library-desktop` 0.1.0 with a 326 kB asar and the sums verified — and it depended
entirely on the person at the keyboard remembering the order, running it on a machine that
already had the Electron runtime, and typing a tag that matched `package.json`. PR CI deliberately
never packages (the desktop job builds the two bundles and smokes the window), so the one build
that ships was the one build nothing checked.

**Decision.** `.github/workflows/release.yml`, triggered only by a `v*.*.*` tag push:

1. **The tag must be the package version.** electron-builder names the artifacts from
   `package.json`'s `version` (`electron-builder.yml`'s `artifactName`), while the tag is typed
   by hand. The first step compares the two and fails the run on a mismatch, before anything
   builds — a v0.2.0 tag over a 0.1.0 `package.json` would otherwise publish 0.1.0 binaries
   under a 0.2.0 name.
2. **`desktop:check`, then the same `desktop:build` a local release runs.** No second packaging
   recipe to drift from the manual one that cut v0.1.0. The window smoke is not repeated: ci.yml
   already opened this exact commit on the pull request that merged it.
3. **`SHA256SUMS` over the deb and the AppImage, then publish with `gh`.** The runner ships `gh`,
   so no third-party release action joins the trusted list for a job whose whole input is a tag.
   `contents: write` is granted to this workflow alone — ci.yml stays read-only. A re-run finds
   the existing release and replaces its assets (`--clobber`) instead of erroring on the
   duplicate, and the concurrency group never cancels a release mid-upload.

**Consequences.**

- **Releasing is a bump by PR, a merge, and a tag push** (README § Desktop app). The releaser's
  machine no longer matters: the runner downloads Electron and builds from the tagged commit,
  and `SHA256SUMS` records which bytes shipped either way.
- **There is no `workflow_dispatch`.** A dispatch starts from a chosen ref and would fail the
  version guard confusingly from anything but the tag; the Actions tab's re-run replays the tag
  run with the guard intact.
- **The workflow's first real run is the next version bump.** Until then it is verified by
  reading it and by its guard failing on a wrong ref. The publish path itself was proven by hand
  for v0.1.0 with the identical commands — which is the point of encoding them rather than
  inventing new ones.

## ADR-0055 — A failed library load puts the connect window back, classified

**Status** Accepted · 2026-12-10

**Context.** A first run against a dead address — or a saved one whose server is down before
the worker has ever cached the origin — left Chromium's own error page as the face of the app:
`loadURL` rejected, the main process logged `[library] could not load …`, and the only way out
was the menu (*Change server…*, *Reload from server*). Electron already reports the failure
properly (`did-fail-load`, with Chromium's net error code); nothing was drawn from it, and the
code separates causes that want different sentences — a refused connection is checked at the
server, a refused certificate is checked at the address and its trust.

**Decision.**

1. **Classify purely, in `policy.ts`.** `classifyLoadFailure(errorCode, url)` maps the code to a
   kind — `unreachable` for the no-answer family (refused, reset, timed out, name not resolved,
   address unreachable), `certificate` for Chromium's -200…-299 certificate range, `failed` for
   everything else — and returns the kind, the code, the failing origin, and the sentence that
   kind carries. The table is unit-tested by code; whether a failure is the main frame's and of
   the origin in force is the caller's check, so the classifier stays a function of two values.
2. **The setup window is the failure surface.** `did-fail-load` is watched on the library window
   alone, main frame only, aborted loads (-3) aside, and only for the origin in force: it logs,
   stashes the classified failure, reopens the setup window (reloading it if it already existed,
   since a shown-but-stale page cannot learn of the failure), and **closes the library window**
   rather than keeping Chromium's page behind the setup one. The setup window is reopened before
   the close, so no moment has zero windows on Linux. The setup window's own `app://` loads get
   no handler and cannot recurse; a reload the worker answers offline is a successful load
   (ADR-0031) and never reaches this path.
3. **The failure rides `desktop:state`, once.** `DesktopState.loadFailure` is backed by a pending
   failure in main-process memory that `readState` takes and clears — one-shot, because it is an
   event, not a setting: the screen copies it into its own state, and re-serving it on every read
   would resurrect a stale danger over a corrected address. The screen renders it as a danger
   alert above the form — title, sentence, failing address — prefills the field with that address
   ahead of the saved server, and offers *Connect anyway* through the existing connect path.

**Consequences.**

- **No privilege changes hands.** The library window still has no preload, no permission is
  granted, navigation policy is untouched (ADR-0050, ADR-0051); the three channels are still
  answered for the setup window's `webContents` only, and the sender check runs before the
  one-shot failure can be consumed. The pending failure is never persisted — `desktop.json`
  still holds exactly one address, because a second setting would be a decision, and this is
  not one.
- **The way back shortens.** From a dead first run, the owner's next act is on the screen in
  front of them — correct the address, or *Connect anyway* once the server is up — rather than
  a menu item whose label only makes sense once you know there is a menu.
- **`e2e/desktop.ts` drives a closed port** against the bundled app and reads the setup page
  itself over a loopback debugging port opened for that launch alone (window titles cannot read
  page text): the alert, the address in it, the prefilled field, and the library title gone.

## ADR-0056 — One tag, three operating systems: the release matrix packages macOS and Windows, unsigned

**Status** Accepted · 2026-12-10

**Context.** The shell shipped for Linux only (gap 9): `electron-builder.yml` carried `deb` and
AppImage targets and one 512 px `icon.png`, and ADR-0054's `release.yml` packaged exactly those
on `ubuntu-latest`. The process was never the obstacle — `CmdOrCtrl` accelerators, every path
from `app.getPath` — so what remained was packaging: the icon formats macOS (`.icns`) and
Windows (`.ico`) require, two more targets, and a CI matrix, because a dmg is built with
hdiutil/`sips` and the NSIS installer stamps its icon with rcedit, neither of which a Linux
runner has. Signing was the open half: electron-builder signs a macOS build whenever it finds
a certificate in the keychain, and asks Apple to notarize a signed one, so a workflow that
merely omitted the settings would fail its macOS leg searching for credentials nobody has —
or worse, succeed on a runner where a stray profile made it half-true.

**Decision.**

1. **A matrix on the tag, then one publish job.** `release.yml`'s packaging job is now a
   three-leg matrix (`ubuntu-latest`, `macos-latest`, `windows-latest`, `fail-fast: false`),
   each leg running the ADR-0054 guard, `desktop:check`, and its own OS's build script —
   `desktop:build` (unchanged), `desktop:build:mac`, `desktop:build:win`, each
   `electron-builder --<os> <target>` behind the same assets+bundle steps, so a local release
   and the workflow's cannot drift. Legs upload only their installers (`.deb`, `.AppImage`,
   `.dmg`, `.exe`); the publish job `needs` all three, merges the artifacts, writes one
   `SHA256SUMS` over every asserted artifact, and creates or clobbers the GitHub Release with
   `gh` exactly as ADR-0054 did. `contents: write` moved down onto that job alone, and the
   version guard gained `shell: bash`, because the Windows runner's default shell is
   PowerShell and would not read it.
2. **Unsigned, stated.** The macOS configuration sets `identity: null` and `notarize: false`
   explicitly, so every CI build is deterministically unsigned and no leg goes hunting a
   keychain or Apple credentials it does not have. Windows configures no signing at all —
   an empty `signtoolOptions` would read as intent — and no certificate secret is invented
   anywhere in the new configuration. The price is known and accepted for a personal app:
   Gatekeeper asks its unsigned-app question on first open, SmartScreen warns about an
   unknown publisher. Signing and notarizing later means a paid Apple Developer ID and a
   Windows code-signing certificate, supplied as CI secrets and one configuration block
   each; that is a deliberate manual step for the owner, not a gap in this one.
3. **The icons are the web icons, redrawn.** `scripts/make-icons.mjs` — already the committed
   generator of `public/icons/*.png` from `src/lib/palette.json` — now also writes
   `electron/assets/icon.png` (byte-identical to `public/icons/icon-512.png`: the same cached
   render), `icon.icns` (eleven PNG entries, 16 px through a true 1024 px `ic10`) and
   `icon.ico` (seven PNG entries, 16–256 px). The mark is rectangles, so every size is drawn
   fresh by the existing supersampling renderer rather than upscaled blurry from the 512:
   the dock icon and the home-screen icon are the same drawing at the sizes each format
   carries, from the one palette source. No new dependency writes the containers; both are
   a header, a directory and PNG payloads.
4. **NSIS is assisted and per-user.** `oneClick: false`, `perMachine: false`,
   `allowToChangeInstallationDirectory: true`, shortcut name `Library`. Per-user is the
   load-bearing choice — no Program Files, no admin prompt, the app installs on a
   locked-down machine — and assisted over one-click because the directory is the one
   installer decision an owner might want. The dmg is the whole macOS ceremony (drag to
   Applications) and carries no zip beside it: a zip exists to feed an auto-updater, and
   this app has none, so the `.blockmap` sidecars of every platform stay in the build leg
   instead of becoming release assets. `electron/packaging.test.ts` holds the contract:
   the three target sections, the explicit unsigned macOS settings, the parseable icon
   containers with their required sizes, and the matrix-plus-publish shape of the workflow.

**Consequences.**

- **A tag now publishes four installers and one sums file** — deb, AppImage, dmg, exe —
  built from the merged commit CI already proved, with `SHA256SUMS` covering every published
  byte (ADR-0054's guard, re-run-replaces-assets rule, concurrency group and absent
  `workflow_dispatch` all survive unchanged). PR CI still never packages.
- **The first macOS and Windows builds happen on the next version tag**, on runners this
  repository does not locally have: the configuration and icons are proven here by parsing
  (the builder loads the config and packages both platforms on Linux until the steps only
  a Mac or Windows host has — `sips`, wine/rcedit — which fail with `ENOENT`), and the
  packaging test holds the textual contract. Installing the `.dmg` and the `.exe` on real
  machines, and their first-open prompts, remain the owner's to witness once.
- **Signing is now the documented manual remainder**, not an accident of omission: a
  Developer ID plus notarization credentials, and a code-signing certificate, each as CI
  secrets with the two configuration lines they unlock. Until then both installers are
  honest about being unsigned, in the config comments and in README's release paragraph.
- **The deb's HomePage is stated in `extraMetadata`** where electron-builder reads it,
  instead of being derived from `.git/config` — a derivation a linked worktree cannot
  satisfy, where `.git` is a file, and which had already made a local `desktop:build`
  fail there. The URL is the repository's own; no other target reads the field.

## ADR-0057 — A relocate only clears the palette when the page actually changed

**Status** Accepted · 2026-12-10

**Context.** The reader cleared the selection palette on every engine `relocate`, and read pending
touch selections unguarded. The vendored paginator also answers `touchend` (it schedules `snap()` in
a `requestAnimationFrame`, which emits a relocate): Chromium ran that frame before the reader's
10 ms read, so the palette survived; WebKit could run the read first, and the snap tore the palette
down as the finger lifted — 5 of 20 touch lifts against 20 of 20 the other way in a harness that
measured the two callbacks. The same unguarded read outlived a real page turn and reopened the
palette with the previous page's CFI, a colour tapped inside the 250 ms `selectionchange` debounce
saved the range from before the last handle move, and Escape in the frame closed the reader over an
unfocused palette. The smoke test dispatched `pointerdown` and `selectionchange` but never
`touchstart`/`touchend`, so none of it could fail red (ex-gap 6).

**Decision.** A page is identified by section plus the CFI of the range the relocate reports — the
visible range's start, which a snap back to the same page reproduces exactly and a real turn never
does. Only a relocate whose identity changed bumps a generation counter, clears the palette and
invalidates the registered live reader; every scheduled read (mouse, touchend, the debounce)
captures the generation at scheduling and aborts if it moved, or if its document's frame left the
page. Palette actions flush a synchronous live read of the document the palette was opened from —
dropping the pending debounce — and save that range; the captured one stands only when the document
holds no live range. Escape in the frame closes an open palette first and leaves the reader only
when none is open; the mouse path still takes focus, the touch path still does not.

**Consequences.**

- **Both orderings of touchend now work**: the snap relocate is a no-op for the palette whether it
  lands before the 10 ms read or after it, and a snap that really turns the page still clears and
  aborts, because its CFI moved.
- **A reflow is a page change.** Settings or a resize that repaginates moves the visible range's
  CFI, so an open palette closes and pending reads abort rather than saving against coordinates
  the layout no longer has. The fraction is deliberately not part of the identity: a changed page
  count moves it while the page on screen stays put.
- **Progress writes are unchanged**: every relocate still records the position, same-page snaps
  included; only the palette and the pending reads listen to the identity.
- **The smoke suite drives the real gesture** — `touchstart`, the selection, `touchend` — then a
  synthesized same-page relocate, an in-frame Escape, a pending read across a real turn, a stale
  colour tap saved live, and the focus rule in both directions (touch: focus never enters the
  palette; mouse: it lands on its first button).

## ADR-0058 — The palette anchor scales by the frame's own transform, read live

**Status** Accepted · 2026-12-10

**Context.** `computeSelection` mapped a range into this window as the frame's origin plus the
in-frame rect. That is wrong on a pre-paginated EPUB at any zoom but 100%: the vendored
`fixed-layout.js` lays the iframe out at the page's unscaled size and scales the element itself
(`transform: scale(zoom)`, `transformOrigin: 'top left'`), and a rect read inside the frame
stays in unscaled pixels, so the palette landed a zoom factor away from the selection — up to a
page width at 50–200%. A PDF is exempt because the same code sizes its frame by the zoom instead
(`onZoom`: width and height multiplied, transform `none`) and pdf.js re-renders the page at that
scale, so its rects are already in window pixels. No test opened a fixed-layout EPUB, so the
displacement had nothing to fail against (ex-gap 7).

**Decision.** `computeSelection` derives the scale from the frame element at read time — its
bounding rect over its `offsetWidth`/`offsetHeight` — and multiplies the in-frame rect by it
before adding the frame's origin. Neither the zoom setting nor the renderer kind is read: the
ratio is 1 on the paginator's untransformed frame and on a PDF's sized-but-untransformed one, so
both map exactly as before, and a zoom changed while the palette is open is picked up by the
next read, the tap flush included (ADR-0057). The bounding rect's corner is where the frame's
(0, 0) lands however the transform is originated, so the mapping does not depend on
`transform-origin` either.

**Consequences.**

- **PDF and flowable behaviour are unchanged**, by construction rather than by a renderer gate:
  the derivation can only produce a scale other than 1 where the frame is actually presented
  scaled, which is the fixed-layout EPUB case it exists for.
- **The assumption is pinned where it can break**: a fixture EPUB with `rendition:layout =
  pre-paginated`, opened in `foliate-fxl` and zoomed to 200% and 50% through the settings slider,
  with the expected anchor computed from the renderer's zoom attribute — an independent source —
  and the frame's geometric and computed-transform scales asserted equal to it. Against the old
  formula the same harness missed the selection centre by 237 px at 200%.
- **Re-vendoring is the risk, and it is now a loud one**: if a future engine sizes the fixed
  iframe the way it sizes a PDF's, the ratio follows the presentation and the mapping stays
  right; if it scales in a way the bounding box no longer reflects, the smoke test's
  zoom-equality assertions fail rather than the palette drifting silently.

## ADR-0059 — A handle drag is not a page swipe, and the swipe waits its turn

**Status** Accepted · 2026-12-11

**Context.** Three mobile selection defects, all in the seam between the reader and the
vendored paginator. First, the palette opened over a handle still being dragged: a
`selectionchange` settle read at 250 ms fired during any pause in the drag, at the range's
then-current position, while the finger was still down. Second, dragging the lower handle
down from a selection anchored at the top of a page made the page jump backwards: the
paginator answered every `touchmove` with `scrollBy` and every `touchend` with a velocity
snap, selection or not, so the page slid under the handle and a rightward drift at lift
snapped to the previous page or section (reproduced in the smoke harness: the page identity
moved backwards after a synthesized handle drag). The paginator's own
`checkPointerSelection` compounded it — the browser placing the focus under the finger on
grab can step momentarily backward past the visible range, and a 700 ms pause to aim at
the handle let the debounce answer with `prev()`, destroying the frame mid-gesture
(reproduced: counter 55% → 44% on a grab-pause). Third, the swipe itself answered jitter:
any `touchmove` scrolled and the last segment's velocity flipped pages on finger errors.
The magnifier a phone shows under the finger during a handle drag was checked and left
alone: it is native OS chrome drawn by neither foliate nor the app, and no stylesheet
removes it while the native handles stay (`-webkit-touch-callout` suppresses the callout
menu, not the loupe; `user-select: none` would kill selection). Removing it means
custom-drawn selection handles — a separate decision, not taken here.

**Decision.**

- **The palette leaves while a finger is down.** Each frame document tracks whether a
  touch or pen is currently down. A `selectionchange` during that time hides the palette
  at once and scheduled reads stand down; the lift (`touchend`, `pointerup`,
  `pointercancel`, `touchcancel`) reads at 10 ms exactly as before and opens the palette
  at the final range. A `selectionchange` that arrives after the lift — the browser
  settling late — keeps ADR-0057's behaviour: the palette stays up and a colour tap
  flushes the live range.
- **Paginator patch 5** (`VENDORED.md`): a `selectionchange` under a still-downed finger
  arms the touch as a handle drag, and `touchmove`/`touchend` then stand down — no scroll,
  no snap, no `preventDefault` against the browser's own handle tracking. Page turns from
  `checkPointerSelection` now require more than the first change or two of a touch, which
  is the focus placement, not a drag past the edge; a continued drag reaches the threshold
  immediately, so extending a selection across pages by holding at the edge still works.
- **The page swipe has two sensitivities**, behind a new `page-swipe` attribute on the
  renderer. `steady` (the default) requires more than 24 px of travel before the page
  follows the finger, locks out a gesture dominated by the cross-page axis, and treats a
  lift slower than 0.5 px/ms as no velocity — snaps decide by position. `sensitive`
  restores the upstream thresholds exactly. The selection rules above apply in both modes:
  they fix a page jump, not a sensitivity. The reader setting is `pageSwipe` on
  `ReaderSettingsValue`, persisted in `library-reader-settings` beside the other reading
  preferences, applied in `applyReaderSettings`, and filled from the defaults for values
  stored before the field existed.

**Consequences.**

- **Swiping to turn a page from selected text still works**: the drag arms only when the
  selection actually moves, and a plain swipe fires no `selectionchange`.
- **Cross-page selection by holding a handle at the page edge still works**, after the
  same 700 ms debounce; only the grab-pause false positive is gone.
- **The native loupe remains** on iOS and Android while a handle is dragged. It is OS
  chrome outside the page; the palette no longer competes with it, and the page no longer
  moves under it. Custom-drawn handles would be a new ADR with real-device verification.
- **Re-vendoring must re-apply patch 5**, alongside 1, 3 and 4 (`VENDORED.md` updated).
- **The smoke suite drives the gestures whole**: a handle drag that must neither turn the
  page (page identity before and after) nor show the palette while the finger is down, a
  backward grab-pause, a small accidental swipe that must not scroll against a deliberate
  one that turns, and the sensitive setting restoring immediate scrolling.

## ADR-0060 — A selection change under a held finger never turns the page

**Status** Accepted · 2026-12-11

**Context.** ADR-0059's count guard did not survive contact with a real device: the
reported backward jump at the top of a page still happened, unchanged. Reproduced before
fixing anything, with the closest harness this Chromium allows — CDP touch events through
the real input pipeline on a mobile viewport, with the selection moved through the
Selection API between touch steps so every `selectionchange` is a genuine browser task in
realistic order (measured separately: CDP touch alone never engages this build's
touch-selection controller — long-press creates no selection and handle drags move
nothing, headed or headless — so the API stands in for the handle's effect, never for
fabricated events). Forward drags with a mid-drag pause were already clean. A backward
selection built up over several changes during a held touch turned the page back during
the pause, finger still down (toolbar counter 47% → 40%): a real drag accumulates
`selectionchange`s within moments, so "more than the first change or two" is reached by
any genuine drag, transient or not, and the debounced `prev()` then destroys the frame
being dragged in. No count separates the grab transient from a continued drag on a live
input stream.

The same reproduction exposed a second dead wire from ADR-0059: `page-swipe` was missing
from the paginator's `observedAttributes`, so its attribute callback never fired and the
sensitive setting had never taken effect — its smoke test had passed through the lift's
snap moving the frame measurement, not through the move scrolling. Measured now with the
finger still down, it reads a flat zero.

**Decision.** The paginator's selection-driven page turn is removed outright (patch 5,
amended): no `selectionchange` under a held touch turns the page, in either direction.
The `selecting` arm now fires on any non-collapsed Range `selectionchange`, and the touch
handlers also stand down on a live non-collapsed selection (`#selectionActive()`), so the
first moves of a drag cannot scroll before the first change lands. The service worker's
shell `VERSION` is bumped (`v2` → `v3`) so the precached patched engine replaces the old
one on the first load after a deploy instead of one stale load later.

**Consequences.**

- **Extending a selection across a page boundary in one held gesture no longer turns the
  page.** The gesture is: lift, turn the page, continue. Within one section the selection
  survives the turn (same document) and the handle can be grabbed again on the next page;
  across a section boundary the range is gone and the passage is re-selected. Accepted:
  the alternative turned pages under the reader's finger.
- **A swipe is selection work only once the selection moves during the touch.** The
  touch handlers compare against a snapshot of the selection taken at `touchstart`: the
  engine keeps a selection live after opening/navigation, and swiping from that untouched
  selection still turns the page in either sensitivity mode (the first live-check draft
  blocked it and the sensitive smoke test caught the regression).
- **Keyboard selection scrolling is unchanged** — it scrolls to the anchor, it does not
  turn pages under a finger.
- **The regression test drives the real input pipeline**: CDP touch on a mobile viewport
  with API-moved selections (genuine `selectionchange` tasks), forward drag with a
  mid-drag pause and a backward build-up with a pause, both asserting the page identity
  never moves. It was red on ADR-0059's code at the backward pause (47% → 40%).
- **The native loupe is untouched** and remains OS chrome (ADR-0059); a real-device check
  of the handle drag itself is still on the manual list, since no harness here can drag a
  native handle.

## ADR-0061 — A touch that starts on a handle is handle work from the first move

**Status** Accepted · 2026-12-11

**Context.** The backward jump still reproduced on a real phone (POCO X3 GT, Brave, tab
and installed PWA alike) after ADR-0060, with a new observation from the device: sometimes
the selection behaves as if the following text belonged to the previous page, and on some
pages it never happens. Measured in the CDP-touch harness with the selection's first
change deliberately delayed (the lag a saturated phone adds between the browser moving
the selection and the task reaching the paginator): the page scrolled 28 px under the
finger before any `selectionchange` of the drag armed the stand-down, then froze. On the
device the lag is larger, and at the top of a page — handle at the column's left edge —
a few dozen shifted pixels put the previous column's last lines under the finger: the
browser resolves the handle against the shifted layout and the selection extends into
the previous page's text. Page-dependent because it needs the anchor near a column start
and a rightward component early in the drag; a purely downward drag was already
axis-locked in steady mode.

**Decision.** A touch that starts within 48 px of a live selection's handle corners (the
first rect's top-left, the last rect's bottom-right) is marked as selection work at
`touchstart`, before any move: no scroll and no snap from the first move, selectionchange
or not. The ADR-0060 snapshot compare still covers drags that start away from a handle
(the selection moving mid-touch), and swipes from the selection the engine keeps live
after opening are untouched unless they start on a handle corner. The shell cache bumps
again (`v3` → `v4`) so the patched precached engine replaces the old one on first load.

**Consequences.**

- **A swipe that starts within 48 px of a handle corner does not turn the page that
  touch.** Rare in practice (handle corners sit at the selection's extremes; a tap first
  collapses or moves the selection), and cheaper than scrolling under a drag.
- **The PWA-vs-tab difference is the service worker, not the code path:** both run the
  same engine, but an installed client serves the precached shell stale-while-revalidate
  — with the version bump it converges on the first load after a deploy instead of the
  second. A server that has not been redeployed serves the old build to both.
- **The regression test now has a third phase**: moves before the drag's first
  `selectionchange` must not scroll the page at all (frame position asserted per move).
  It was red on ADR-0060's code at 14 px by the second move.
- Real-device confirmation on the POCO remains on the manual list: no harness here can
  drag a native handle, and MIUI's edge gestures can also cancel touches that start at
  the very screen edge (seen as `pointercancel` in the harness log) — a separate check
  from this fix.

## ADR-0062 — A slow deliberate swipe turns the page; steady keeps its selection stand-downs

**Status** Accepted · 2026-12-11

**Context.** Owner report from a phone: turning a page by swiping "cuesta deslizar" —
the gesture feels like it takes a deliberate, straight, fast push. Nothing in the
selection patches (ADR-0060, ADR-0061) is responsible: they stand down only when the
selection itself moves under the finger, or starts on a handle corner. The cost was
stacked in `steady` itself, in three places. The 24 px deciding travel was consumed
without ever being scrolled, so the page lagged the finger by the threshold for the
whole gesture. The axis lock fired on a bare majority (`across > along`), so a thumb's
natural diagonal arc — across equal to or a little more than along, at the moment the
threshold was crossed — locked the whole gesture out. And the lift zeroed any velocity
under 0.5 px/ms and then snapped by position alone, whose centre crossing needs half a
page of drag: an ordinary slow swipe of a quarter page pulled the page out under the
finger and put it back. A fourth, smaller find while retuning: `applyReaderSettings`
returned before setting `page-swipe` for fixed-layout books, so a PDF always swiped
`steady` whatever the setting said — the same dead-wire shape as ADR-0060's missing
`observedAttributes`.

**Decision.** `steady` is retuned, `sensitive` and both selection stand-downs are
unchanged:

- **8 px of deciding travel, repaid.** The gesture engages past 8 px on either axis,
  and the engaging move scrolls the accumulated travel from `touchstart`
  (`sx - x`, `sy - y`) instead of only the last segment, so the page sits under the
  finger from the first scrolled move rather than trailing it by the threshold.
- **Dominance, not majority.** The cross-axis lockout needs `across > along * 1.5`. A
  diagonal swipe engages and scrolls by its along-axis component (which is all
  `scrollBy` ever used); a handle drag's real defence is `#selectionActive()` and the
  ADR-0061 near-handle mark, with the axis lock as the third line, for a cross-axis
  gesture with no selection in play.
- **Travel is intent at any speed.** The velocity floor drops to 0.2 px/ms, and a net
  along-axis travel of 15% of the page size at lift turns the page in the travel
  direction regardless of lift speed — below that, the position snap is unchanged.
- **`page-swipe` is set for fixed-layout too**, before the zoom-only return, so the
  setting reaches PDFs. The shell cache bumps `v4` → `v5` (ADR-0061's reasoning: an
  installed PWA must meet the patched precached engine on the first load).

**Consequences.**

- **A finger error still does not turn the page.** The smoke test's 18 px slow drag now
  visibly follows the finger and snaps back on lift, counter unmoved — responsiveness
  in the drag, patience at the snap.
- **Steady vs sensitive is a narrower gap**: 8 px of slop, an axis-dominance lockout
  and intent-by-travel, against upstream's immediate first-move scrolling. They fix
  different complaints and the setting stays.
- **The smoke phases are the retune's proof**: the small drag following the finger
  without turning, a diagonal swipe (more across than along) turning, and a 240 px
  drag at 0.15 px/ms — under the old velocity floor and short of half a page —
  turning on travel alone. All three were dead or refused on ADR-0059's thresholds.
- Real-device confirmation on the POCO remains on the manual list, as with ADR-0061:
  the harness drives synthesized touches, and the phone's own feel is the owner's
  verdict to give.
## ADR-0063 — A swipe settles with a slide, across sections too

**Status** Accepted · 2026-12-11

**Context.** The paginator already owned a settle animation — `animate()` over 300 ms,
gated on an `animated` attribute upstream demos set — but the app never set that
attribute, so the gate was dead: a swipe's lift teleported. Measured in the smoke
harness (frame x sampled from the lift): one sample at the drag's end (−1416), the
next at the settled page (−2336), nothing between. Toolbar and keyboard turns jumped
the same way. Within a section the finger drags the page directly, so the teleport
was only ever the remainder of the turn; at a section edge it was worse, because the
snap first slid (had it animated at all) onto the blank sentinel page past the
section's last text page and then cut to the next section's first page.

**Decision.**

- **The app sets `animated` on the paginator renderer** in `applyReaderSettings`
  (the fixed-layout renderer is untouched: it has no touch handlers and no slide).
  The settle then applies in both `page-swipe` sensitivities — it is the finish of
  the gesture, not its triggering.
- **Paginator patch 5, extended (timing).** The slide's duration scales with the
  travel left instead of taking a full page-turn's 300 ms for a few pixels: 90 ms
  plus 210 ms per page of remaining distance for a default settle. A snap passes
  velocity-aware timing: a flick (≥ 0.8 px/ms at the lift — above the 0.6 px/ms steady
  synthesizes for a deliberate travel under ADR-0062, which is a commit signal, not a
  speed) eases out from the
  finger's own speed — `2 × distance / speed`, clamped to 90–320 ms, which is
  easeOutQuad's opening speed — while a slow lift, which has no speed to continue,
  accelerates gently from rest on easeInOutQuad and takes the distance-scaled
  duration. A new touch or scroll command cancels a slide still settling (a
  generation token on the paginator), so a fast second swipe takes the page from
  the first instead of fighting its animation. Under `prefers-reduced-motion` the
  slide is instant, as it already was on a hidden page.
- **Paginator patch 5, extended (section edges).** A touch snap that commits to the
  blank sentinel page past a section's edge no longer slides onto that blank and
  cuts. It loads the adjacent section, places that section's sentinel blank at
  exactly the partial travel the finger already made into the old section's blank
  (the two blanks are the same page background, so the swap is invisible), and
  slides the remainder into the first (or last) text page. One continuous turn
  across the boundary, with no blank screen in between.
- **The shell cache bumps** (`v5` → `v6`; ADR-0062 took `v5` for its retune) so the
  patched precached engine replaces the old one on the first load after a deploy.

**Consequences.**

- **Anchors stay instant.** TOC jumps, search results and selection scrolling take
  the non-`snap`, non-`smooth` path and never animated; only a swipe's settle and a
  programmatic page turn slide.
- **A programmatic turn at a section edge keeps the upstream sequence** — slide to
  the sentinel blank, then the adjacent section placed on its first page. The
  slide-through placement is a touch-snap behaviour: it needs the finger's partial
  travel to preserve, which a button press does not have (it would still work with
  a full page of travel, at the cost of a second full slide; not taken).
- **Fixed layout (PDF, AZW3, pre-paginated EPUB) is unchanged:** its renderer has
  no swipe handling at all, so there is no gesture to settle and a page swap stays
  instant. Giving it one is a separate decision, not this one.
- **Rapid programmatic turns are still dropped while one settles** (`#locked`);
  a touch during a settle cancels the slide and drags from wherever the page is.
- **The regression test samples the lift**: a flick forward and a slow snap-back
  must each pass through intermediate frame positions in steps well below the
  remaining distance (red on the old code: two samples, 920 px apart, no step
  between), and a flick at Chapter 1's last page must land on Chapter 2's first
  page — heading and counter — with the section on screen.


---

## ADR-0064 — The browser is the desktop renderer's surface; the PWA is retired

**Status** Accepted · 2026-12-11 · supersedes ADR-0031 and ADR-0036

**Context.** ADR-0031 made the web client a PWA: a hand-written worker precaching the shell and
the foliate engine, a manifest and icons, per-book bytes in IndexedDB, snapshots and write
queues in `localStorage` (ADR-0036 warming pdf.js on save). Since then the desktop shell has
shipped (ADR-0050): its library window loads the client the server serves, sandboxed, with no
preload and no IPC. In that window the installed PWA was never the product — the window is —
and the worker was a second copy of the app to keep in sync: two precache lists in
`public/sw.js` that had to be hand-updated at every re-vendor, a shell-cache `VERSION` bump
consequential enough that ADR-0060, ADR-0061 and ADR-0062 each recorded one, and a stale-while-
revalidate shell that could serve yesterday's engine on a phone (ADR-0061's PWA-vs-tab note).
Meanwhile offline reading got a real home: the Android client (ADR-0065) stores books as files
and everything else as SQLite rows, with no cache-list to maintain.

**Decision.**

- **Retire the PWA.** `public/sw.js`, `public/manifest.webmanifest` and `public/icons/` are
  deleted; `index.html` links no manifest or icon; nothing registers a worker.
- **The web client is online-only.** `app/lib/offline.tsx` and `app/lib/offlineStore.ts` are
  deleted with it: no IndexedDB books, no `localStorage` snapshots or write queues, no
  *Not synced* cards, no Offline shelf filter. A create goes straight to the API.
- **The web client's job is restated:** it is the renderer the Electron library window loads
  from the owner's server (ADR-0050), and the same build is what a browser gets. `/components`
  (the sheet) is unchanged.
- **Offline reading is Android's** (ADR-0065): per-book files plus a SQLite store and queues
  in `mobile/lib/offline/`, under the same capture-time and tombstone rules (ADR-0023,
  ADR-0040) the worker queues obeyed.

**Consequences.**

- A dead network in the browser or the desktop window is a failed load — classified by the
  shell into its connect window (ADR-0055) — never a cached shell answering from precache.
  There is no first-offline-boot problem, no `VERSION` bump ritual, and no precache list for
  re-vendoring to regenerate (`VENDORED.md` records the change: no list to maintain).
- ADR-0031 and ADR-0036 are superseded whole; their content stands as the record of the
  design that shipped. ADR-0043's annotated-set-in-IndexedDB is likewise gone with the store
  that held it; the Android store keeps the same idea as SQLite rows.
- Anyone with the old PWA installed keeps a worker that serves the last precache until the
  browser discards it; the server no longer sends `sw.js`, so no new install is possible.
  This is a single-owner deployment: no migration path is owed.
- The smoke suite no longer boots offline; it proves two-device convergence by position
  instead (gap 8 in `ARCHITECTURE.md` records what that proof does not cover).

---

## ADR-0065 — An Android client: Expo prebuild, the native Readium engine, a token per device

**Status** Accepted · 2026-12-11

**Context.** Offline reading needed a home that is not a browser cache (ADR-0064). The phone
also needs what the web reader cannot give it: a native text-selection surface with real
annotations on Android, a PDF renderer that needs no 3.7 MB of JavaScript, and storage that
survives the OS evicting caches — the Android contract, not the PWA one. Options were a
wrapper around the web client, a bare React Native app, or a managed one. The server meanwhile
had exactly one credential: the sliding `httpOnly` session cookie, which a native client has
no cookie jar to keep and no reason to share with its browser.

**Decision.**

- **`mobile/` is Expo SDK 58.1.2 + React Native 0.88.2, prebuild, no EAS.** `expo prebuild`
  generates `mobile/android/` (gitignored, rebuilt by CI's `mobile` job and locally by
  `npm --prefix mobile run prebuild`); nothing hand-edited lives in the generated tree. What
  must survive prebuild lives in `mobile/app.config.js` — the root-version-derived
  `versionCode` and a local `withAppBuildGradle` mod enabling core-library desugaring, because
  the installed `expo-build-properties` 58.0.12 schema has no `enableCoreLibraryDesugaring`
  flag and Readium 3.3.0's AAR metadata refuses to build without it — or in `mobile/app.json`.
- **The engine is Readium, natively:** `react-native-readium` 5.3.0 (Readium Kotlin 3.3.0 +
  pdfium, Nitro modules; JitPack; compileSdk 37, targetSdk 36, minSdk 24, Kotlin 2.3.20).
  EPUB selection is native, highlights are Readium decorations, and a PDF renders through
  pdfium. Rejected: wrapping the foliate web reader (a WebView shell inherits the PWA's
  problems and gains none of the native selection), and EAS (a hosted build service for a
  one-person CI that already runs Gradle).
- **One bearer token per device.** `POST /api/auth/device` verifies the owner's
  username/password (throttled like login) and mints an `ldt_` token; only its SHA-256 is
  stored (`device_token`, migration 14), exactly as for the session cookie. The phone keeps
  the token in the platform secure store — never the password. The token's life is **fixed**
  at mint (`DEVICE_TOKEN_DAYS`, 90 days, no sliding): a lost phone stops working at expiry
  and can be revoked meanwhile (`GET`/`DELETE /api/auth/devices[/:id]`); rotating the
  credential revokes every token (`upsertOwner`).
- **The guard reads bearer first, and alone.** An `Authorization` header carrying anything
  other than a live device token is a `401`; it never degrades to the cookie beside it. Only
  a request with no `Authorization` header at all reaches the cookie, so the web session is
  untouched and a native client with a stale token is told to sign in again.
- **Offline is SQLite + files** (`mobile/lib/offline/`): `library.db` holds the catalogue
  (newest 1000), positions, annotations and the three queues; saved bytes live in the
  document directory, unsaved opens in the cache directory. Flush order and verdicts are
  ADR-0040's, replayed on reconnect, foreground and a 30 s timer. **Sign out** keeps the
  store; **Change server** resets it, because the rows belong to the server that minted them.
- **The visual system is generated, not forked:** `scripts/make-mobile-tokens.mjs` writes
  `mobile/theme/tokens.ts` from `palette.json`, `src/index.css` and `tailwind.config.js`;
  screens are pure `StyleSheet` under `useTheme` (no NativeWind), the display face is the
  system serif, and `check-tokens.mjs` scans `mobile/` with the same rules.

**Consequences.**

- Measured on an Android 35 emulator end to end: setup → sign-in (token) → shelf → EPUB →
  page turn → progress on the server → selection → a Moss highlight painted and synced → PDF
  through pdfium → dark mode. The suites that prove the rest: 152 server tests, 31 browser
  smoke tests, 58 Electron tests, 43 mobile tests, four typechecks, token guard, `expo-doctor`
  20/20, and CI's prebuild + `assembleDebug`.
- Two engines now read one book (ADR-0066), and the Android PDF navigator's limits (read-only)
  and AZW3's absence (gaps 5 and 7) are the price of the native surface.
- The token is a second credential to reason about — deliberately: fixed, hashed, revocable,
  and dead the moment the password rotates. `last_used_at` moves at most hourly so the lookup
  stays a read on a 1-core box.
- `mobile/android/` being generated is a standing temptation to patch Gradle by hand; the
  desugaring mod in `app.config.js` and the signing transform in `scripts/android/sign.mjs`
  exist so nobody has to.

---

## ADR-0066 — Two position dialects share one shelf

**Status** Accepted · 2026-12-11

**Context.** The web reader stores foliate CFIs; the Android reader's Readium engine produces
locators — JSON with `href`, `type` and `locations`, meaningless to foliate and vice versa. One
`progress` row per book and one `annot` set per book (ADR-0022, ADR-0040) now have to hold
both writers without either client misreading the other's string as its own: the failures are
silent (a wrong restore, a highlight painted at a wrong passage) rather than thrown.

**Decision.**

- **`dialect` says how to read the string.** Migration 15 adds `dialect text not null default
  'cfi' check (dialect in ('cfi', 'locator'))` to `progress` and `annot`. The string stays in
  the `cfi` column either way — opaque to the server — and the dialect is part of the wire
  types in `shared/reader.ts`; omitted means `'cfi'`, which covers every row written before
  the column existed.
- **Each client paints only its own dialect.** The web reader filters locator annotations out
  of the list it loads and never paints them; the phone does the mirror image in
  `mobile/reader/readerLogic.ts` — CFI rows are listed, labelled *Created on the desktop
  reader*, and skipped by the decoration builder.
- **Convergence rides on the shared fields.** `fraction` and `section` mean the same thing in
  both dialects, and capture time already orders the writes (ADR-0023): the web resumes a
  locator progress with `goToFraction(saved.fraction)` after `init`, and the phone opens a CFI
  progress at the position nearest its fraction. The newest capture wins, as before
  (ADR-0040); the position *string* is never converted.
- **Format limits are stated, not papered over.** A PDF on Android opens through pdfium but is
  read-only — the Android PDF navigator exposes no selection — under the standing notice
  *PDFs are read-only on Android. Highlights and notes live in the desktop app*; bookmarks
  work in both formats. AZW3 is not read on Android at all: `ReaderRoute` answers *AZW3 can
  only be read on the desktop app*.

**Consequences.**

- What is lost, recorded as gaps 5–7 in `ARCHITECTURE.md`: PDF highlights/notes cannot be made
  on the phone; a highlight made in one engine is invisible — unpainted, and on the web even
  unlisted — in the other, though its row, excerpt, colour and note are all on the server;
  AZW3 stays desktop-only. Converting between a CFI and a Readium locator is a mapping nobody
  has built, and until one exists no client pretends the other's passage is shown.
- The server stays dialect-agnostic: it stores, orders and tombstones strings. All
  interpretation is client-side, under each reader's own guard (the web still resolves a CFI
  against its book before trusting it, ADR-0022).
- A dialect value outside the check constraint cannot be written; a future third engine is a
  new migration and a new value, not a reinterpretation of this one.

---

## ADR-0067 — The Android release is signed in CI and publishes APK and AAB

**Status** Accepted · 2026-12-11

**Context.** A release is a `v*.*.*` tag (ADR-0054), and since ADR-0056 that tag also packages
macOS and Windows. Android adds a constraint none of those have: the signing key is the app's
identity forever — an APK installed today can only be updated by a build signed with the same
key — and the release build is a different animal from debug. Measured: the first signed
release crashed the moment the reader opened, `NoSuchMethodException` in
`ReaderViewModel(Publication, Locator)` instantiated by reflection, because R8 strips classes
nothing references statically. Debug never reproduced it; CI's PR job builds only
`assembleDebug`.

**Decision.**

- **The keystore lives outside the repo** (`~/.config/abookado`, alias `abookado`) with a
  local backup. CI receives it as the secrets `ANDROID_KEYSTORE_BASE64`,
  `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`;
  `scripts/android/release.mjs` decodes it into the runner's temp dir (mode `0600`, never the
  workspace, so it can never be committed or uploaded) and refuses to continue if the
  generated project is missing — no unsigned fallback.
- **Signing is injected, not committed.** `scripts/android/sign.mjs` rewrites the generated
  `build.gradle` (prebuild output, regenerated every run) to point its `release` build type
  at an env-fed `signingConfigs.release`, failing loudly if the expected blocks are absent
  rather than shipping debug-signed or unsigned. `npm run android:release` is the whole flow:
  prebuild → sign → `assembleRelease` + `bundleRelease` → `Library-<version>-android.apk` and
  `.aab` in `dist-packages/`.
- **Versioning is derived, never typed twice.** `versionName` is the root `package.json`
  version; `mobile/app.config.js` derives `versionCode` as
  `major*10000 + minor*100 + patch` (0.3.2 → 302). `release.yml`'s `android` job (JDK 17,
  the runner's preinstalled Android SDK, `npm ci` at root and in `mobile/`) repeats the
  tag-vs-`package.json` guard on its own leg, and `publish` now needs `[package, android]`:
  one `SHA256SUMS` covers the desktop installers and both Android artifacts (~117 MiB APK,
  ~77 MiB AAB at 0.3.2, signed `CN=Abookado` — verified with `apksigner`).
- **The R8 keeps stay.** `mobile/app.json` carries `-keep class com.reactnativereadium.**
  { *; }` and `-keep class org.readium.** { *; }` as `extraProguardRules`. Removing them
  reopens the reader crash above; they come out only when a signed release build has been
  opened in the reader without them.

**Consequences.**

- Losing the keystore or its passwords strands every installed APK: no successor can be
  signed, so the installed app cannot be updated in place. The backup is a manual-list item
  in `BACKLOG.md`, not a build setting — the same shape as the unsigned desktop installers
  (ADR-0056), except here the key already exists and is irreplaceable.
- PR CI proves the app links (`assembleDebug`, `ci.yml`'s `mobile` job); only the tag proves
  it signs and survives R8. That asymmetry is why the definition of done in `AGENTS.md`
  requires a signed release build, actually opened, for signing/ProGuard/native-reader
  changes.
- Re-running a release replaces its assets (`--clobber`), Android's included; a re-signed
  re-upload of the same version would still need the same key, which is the point.

---

## ADR-0068 — No emulators on this PC; GitHub's runners may still use one

**Status** Accepted · 2026-12-11

**Context.** ADR-0065's first end-to-end measurement of the Android client ran on an
Android 35 emulator on the developer's PC. That PC is also where every local test, build
and manual pass starts, and an emulator there is now a standing cost with no standing
benefit: the plain-Node suite, the types and a compile-only `assembleDebug` already prove
everything a local run proves except the feel of the real surface, which no emulator
settles anyway (the touch paths in `docs/BACKLOG.md` say so themselves). The decision is
the owner's, and it is deliberately scoped: this machine only. GitHub's runners are
someone else's computers; an emulator there costs the project minutes, not the PC, and
nothing here forbids CI from using one.

**Decision.**

- **Locally, no device emulator — for tests, builds or manual passes.** No Android
  emulator/AVD (or any other device emulator) is run on the developer's PC. The local
  Android verification ladder that replaces it is `typecheck:mobile`, the plain-Node
  `test:mobile` suite (no device, no emulator), and `expo prebuild` + `./gradlew
  assembleDebug` — compile-only, the same native-link proof CI's `mobile` job runs.
  Running the app locally means a physical Android device: the signed-APK pass in
  `docs/BACKLOG.md` absorbs ADR-0065's old emulator checklist whole.
- **The sanctioned local entrypoint that could boot an emulator is gone.**
  `mobile/package.json`'s `android` script (`expo run:android`, which picks or boots a
  connected emulator when no hardware is attached) is removed; no documented local
  command launches an emulator. `README.md`'s Android block now ends at the compile.
- **CI is exempt.** An emulator on GitHub-hosted runners remains allowed, here and in
  any future job. Today none runs — CI's mobile proof is the Node suite, the types and
  `assembleDebug` — and adding an emulator job there needs no one's permission beyond
  the usual PR; it simply must never be recreated as a local step.
- **Headless browsers and Xvfb are not device emulators.** Playwright's Chromium and
  the desktop shell's `xvfb-run` smoke, in CI and locally, are untouched by this ban;
  they virtualise a display, not a phone.
- **ADR-0067's "actually opened" keeps its teeth, with the venue named.** A signed
  release opened on a physical device locally, or opened by an emulator in a GitHub
  CI run, satisfies it. An opening in an emulator on this PC never does — that opening
  is the thing being retired, not a shortcut around the physical pass.

**Consequences.**

- ADR-0065's emulator measurement stands as the historical record of that pass; as a
  method it is superseded by this ADR. The first full run of the current build is the
  signed APK on the physical phone, checklist and verdict in one sitting.
- Local feedback loses the emulated end-to-end loop: a native change is proved to
  compile and to pass the pure-logic suites here, and proved to *run* only on hardware
  (or in CI, if a runner emulator is ever added). That trade is the decision, accepted
  with open eyes.
- Nothing in CI changes on this branch: no emulator job is added, and none is removed.
  The exemption is permission for the future, not a job in the present.

---

## ADR-0069 — The port is its own field, in both clients' setup

**Status** Accepted · 2026-12-11

**Context.** Each client asked for one address and parsed a port out of it: `nas:8080` on the
desktop, `192.168.1.10:8080` on the phone. The default was the API's own 8787 for `http` and
443 for `https`, and both clients accepted an explicit port — but only if the owner remembered
where the colon went and typed it inside the address. The setup screens' own hints had to
teach it ("a domain, or an address with a port"), and the field is the first thing a new
install sees. A deployment that publishes the container on 8080 (`LIBRARY_PORT`) or behind a
proxy on 8443 is a normal deployment, not an advanced one, and its port is not an edit of the
owner's domain — it is a second fact. The `host:port` spelling also collided with the shell's
own scheme detection: `nas:8080` parses as the scheme `nas` and the path `8080`, so a
single-label LAN box had to be written with its scheme to be accepted at all.

**Decision.**

- **Two fields, one address.** The setup screens — `desktop/ConnectScreen.tsx` and
  `mobile/screens/SetupScreen.tsx` — ask for **Server address** and **Port**, and compose them
  into the one string their own parser validates. The address field still accepts a port, so
  an existing saved server keeps working: the port field is an override, and on open it is
  prefilled by splitting the saved address.
- **The shape is shared, the scheme is not.** `shared/serverAddress.ts` holds the two pure
  rules, `splitAddress` (a canonical address → host + port) and `composeAddress` (host + port +
  a default scheme → the address to parse). The clients differ only in that default: the phone
  makes a bare host `http` (a LAN box), the shell makes it `https` (a domain) — the difference
  ADR-0049 already records. Nothing else about the two forms may drift.
- **A port in its own field is not the `host:port` ambiguity.** `composeAddress` makes the
  scheme explicit when it appends a port to a scheme-less host, so `nas` + `8080` is
  `https://nas:8080` on the desktop and `http://nas:8080` on the phone. The old "write the
  scheme out for a single-label name" rule is gone from the owner's way: it was a consequence
  of the ambiguity, and the ambiguity no longer exists once the fields are separate.
- **An out-of-range port gets the port's own sentence, not "unreadable address".** `new URL()`
  throws on `:70000` before any rule can say why, so each validator checks the written port
  before parsing: the phone's existing `port` refusal, and a new one on the shell
  (`'A port has to be a number between 1 and 65535.'`). What 8787 means is unchanged: the
  default for a port-less `http` address on the phone, and only that.

**Consequences.**

- Nothing in the wire, the server or the stored formats changed: `desktop.json` and the phone's
  secure store keep one canonical address string, so an install that never touches the port
  field behaves exactly as before.
- The split is lossy for one case only — an `https` address whose written port was 443
  serialises without it, so the port field opens empty and the address decides. That is the
  same address, and it is what the origin parser has always done.
- Both suites carry the round trip (split → compose → the same string) and the refusal:
  `mobile/test/config.test.ts` and `electron/config.test.ts`. The shared module has no suite of
  its own on purpose — each client proves the half it owns, with the scheme it actually uses.

---

## ADR-0070 — A written scheme keeps its own port; only a bare host gets 8787

**Status** Accepted · 2026-12-11 · amends ADR-0049 and ADR-0069's port default

**Context.** The phone's address rules made every port-less `http` address mean the API's own
8787: `192.168.1.10` became `http://192.168.1.10:8787`, which is right, but `http://library.vpn`
became `http://library.vpn:8787` too — and `http://` written out means port 80. Somebody behind
a VPN or a plain proxy who typed the scheme they were actually served on was silently moved to a
port that is not listening there, and the failure looked like a dead server. ADR-0049 gave the
phone an `http` default because a LAN box is what it usually points at; that default is about a
*guess*, and a written scheme is not a guess.

**Decision.**

- **The default port follows the spelling.** `192.168.1.10` (no scheme) is still
  `http://192.168.1.10:8787` — the LAN box behind the router, which is this API. `http://host`
  keeps 80 and `https://host` keeps 443, because the owner said which scheme they are served
  on. A port written anywhere (`host:8080`, `http://host:8080`, or the port field) still wins
  over all of it.
- **The setup screen says so.** Both hints name the rule: the address hint that a bare host
  answers on 8787, the port hint that empty means a bare host gets 8787 while `http://` keeps 80
  and `https://` keeps 443.
- **Nothing else moves.** The desktop shell never had this default (a bare host there is
  `https`, and `https` keeps 443), the stored address is still one canonical origin, and
  `DEFAULT_HTTP_PORT` stays a single constant with a narrower meaning.

**Consequences.**

- A server reached as `http://library.vpn` now works without the owner appending a port that
  the address did not have. The rule costs one condition, not a second code path: `new URL()`
  already treats a written `http:` as port 80 once nothing overrides it.
- An address saved before this change is canonical (`http://192.168.1.10:8787`), so the setup
  screen opens on the same server: the port is there, written, and composing it back is a
  no-op. Clearing that port field is the one place the new rule is visible — an `http://` host
  then means 80, which is the point.
- The test table carries both halves: the bare host on 8787, and `http://` / `https://` on their
  own ports with and without an explicit one.

---

## ADR-0071 — An address is asked before a password is

**Status** Accepted · 2026-12-11

**Context.** The phone's setup screen stored any address that *parsed* and moved straight to the
sign-in form. Whether anything was listening at that address was learned by `POST
/api/auth/device` — the first request that carries a password — after the owner had typed one,
and a wrong port reached that form as a 20 s timeout with the password already spent. The
desktop shell has never worked that way: `electron/probe.ts` asks `/api/health` before a window
opens, and the setup screen turns its verdict into *No library answered* plus *Connect anyway*
(ADR-0055). The phone had the same route and never asked.

**Decision.**

- **The phone asks the address first.** `probeServer` in `mobile/lib/api.ts` calls
  `GET /api/health` — the one route that answers without a credential — with a 6 s ceiling
  instead of the 20 s a request gets, because this runs while somebody waits on a form.
  `SetupScreen` runs it after the address validates and **before** `setServer` stores anything:
  an address nothing answers is not saved and does not open the sign-in form. The sentence
  stays under the fields, so the fix is at hand.
- **Three failures, three sentences.** Nothing answered (the address, the port or the server:
  the one the owner can act on), something answered and is not a library (an HTTP status —
  usually a port that belongs to another service), and a library that answered `ok: false`
  (not ready). Collapsing them into "could not connect" is what sends people hunting for the
  wrong problem.
- **The sign-in form repeats the check, quietly.** `LoginScreen` probes on mount and shows the
  same sentence when the stored server stopped answering. It does not block the form: a
  password typed while the network came back must still work, and the form's own error path is
  unchanged.
- **The probe carries no token.** It runs before one exists, and `/api/health` is public by
  design (`server/app.ts`). The desktop's probe stays as it is — it classifies more (DNS,
  refused, TLS, a certificate this machine refuses) because it feeds a window that must explain
  why it did not open (ADR-0055).

**Consequences.**

- A wrong address costs a 6 s wait and a sentence under the field, not a password, a request
  and a 20 s timeout. A right one costs one extra round trip on setup and on sign-in — both
  against a box on a LAN.
- The setup screen can no longer store a server that is down. That is the point, and it is also
  the cost: setting the phone up while the server is off is not possible, and the sentence says
  why.
- `mobile/test/api.test.ts` pins the three verdicts and that no `Authorization` header is sent;
  the desktop's `probe.test.ts` keeps its own table.

---

---

## ADR-0072 — Opening a book reads the position; a locator is listed by its text

**Status** Accepted · 2026-12-11 · amends ADR-0023 and the cross-engine half of ADR-0066

**Context.** Two bugs came from the same missing step.

The Android reader resumed from its own SQLite row and never asked the library what position
was stored. A book read on the desktop therefore opened on the phone at the phone's older page
(or at the start when the phone had never seen it), and the engine's first location report was
queued as a capture stamped `Date.now()`. The server's forward-only guard did exactly what it
was told: a manufactured capture newer than the desktop's won, and the desktop's progress
disappeared. The web had the mirror image for a locator progress: it opened at the text start,
queued that relocate, and only then jumped to the saved fraction. A reader must not write a
position nobody moved to.

The second bug was not on the server. A note made on Android stored a Readium locator with
`dialect: 'locator'`; the web filtered every locator row out of its list, so the note looked
unsaved. The row, its excerpt, its colour and its note were all in SQLite on the server. The two
engines do not share a position string (ADR-0066), but they do share the selected text.

**Decision.**

- **A position is read before it is written.** Both readers fetch `GET /api/books/:id/progress`
  before opening the file. Android reconciles the library's row with its SQLite row by capture
  time: an unsent queued write captured later is kept, a queued write the library has outlived is
  dropped (the server would refuse it), and a newer library row is adopted under the capture it
  was written with. The response now carries that capture as `capturedAt`; `updatedAt` remains
  the server's arrival clock, and an older client that ignores the new field is unaffected.
- **Opening is not a capture.** Android remembers the location events the engine emits before the
  publication is ready (and the publication's first position), ignores them afterwards, and skips
  a reflow whose locator key is unchanged; the first write is a real move. The web arms progress
  only after `init` and the locator-fraction jump have landed. A read-only open writes nothing.
- **A locator annotation is listed, not hidden.** The web no longer filters `dialect: 'locator'`
  out. It marks the card *From Android* and paints it by finding the locator's
  `text.highlight` (with `before`/`after` as context) in the section's document and deriving a
  CFI in memory with `getCFI(index, range)`. A jump uses that CFI; when the text no longer
  matches, it falls back to `locations.totalProgression` and then to the chapter href. A row that
  cannot be placed is still listed, labelled; it is never painted on the wrong sentence.
- **The phone keeps its honest half.** A CFI annotation is still listed labelled *Created on the
  desktop reader* and not painted; its note text is now editable because that is a `PATCH`, not a
  position write.
- **The note UI matches the sheet's.** The mobile reader draws the reader toolbar and its panels
  with Lucide icons (`lucide-react-native` over `react-native-svg`), a progress readout, a
  bookmark toggle, settings and TOC sheets, and annotation cards with kind icons, filter chips,
  *Not synced*, edit and delete. The composer caps text at the web's 2,000 characters, and a
  selection locator is serialized within the route's 4,096-character ceiling by capping its
  context first and dropping it second — never by truncating JSON into something unparseable.

**Consequences.**

- Opening a book on either client no longer changes its stored position. The first write after
  the last device read is the one the owner actually made, so a two-device library converges on
  the position the last person read, not on the last person to open the book.
- Cross-engine annotations are one-directional: Android→web is listed, jumpable and painted;
  web→Android is listed and editable but not painted. Gap 6 in `docs/ARCHITECTURE.md` is narrowed
  to the direction that is still missing, and the backlog's item 6 says so.
- The derived CFI is memory only: no second position is written to the server, so a book edited
  outside the library falls back to the fraction instead of carrying a stale mapping.
- `progress` gains one optional wire field (`capturedAt`), the server suite pins its round trip,
  `mobile/test/offline.test.ts` pins the adoption rules, `mobile/test/reader.test.ts` pins the
  locator key, serialization cap and decoration filter, and `e2e/app.spec.ts` creates a locator
  row through the real route and proves the web lists, labels and jumps to it.

---

## ADR-0073 — An offline write is one durable step, and a refused flush is said out loud

**Status** Accepted · 2026-12-12 · amends ADR-0037 and ADR-0040 on the client side, narrows
gap 1 in `docs/ARCHITECTURE.md`

**Context.** ADR-0037 and ADR-0040 decided what a queue entry *means*: an id the client mints,
a create replayed idempotently, a delete kept as a tombstone, a `409` reported as *removed
elsewhere*, a `4xx` reported as *the library refused it*. Reading the Android store against
those promises found six places where the implementation had not kept them.

1. A create or a delete wrote the visible row and the queue entry as two independent durable
   writes, in opposite orders. Android reclaims a backgrounded app without warning, so a kill
   between them lost the write for good: a delete with no tombstone came back on the next list
   read, and a create with no entry sat on screen while the panel said it was synced and the
   next list read destroyed it.
2. `reset()` — *Change server* — emptied the store while a flush was still awaiting the
   network. The answer then wrote the **old** library's position and annotations under book ids
   of the new one, permanently, since nothing was queued any more. A `save()` in flight was
   worse: the file was deleted under it and the row written afterwards.
3. `flush()` was gated on `isInternetReachable`, which on Android requires a **validated
   upstream**. A library on the same LAN (or behind a captive portal, or a VPN with no
   downstream) answers every read while that flag stays false, so writes queued forever with a
   *Sync now* button that returned in silence and a retry timer that never started.
4. The flush's own result was discarded. A create the library refused (`404` book deleted,
   `409` tombstone) deleted the queue entry **and** the local row — the only copy of the note —
   and left the panel reporting zero pending changes.
5. A note edited while its create was in flight was lost: the POST carried the snapshot taken
   before the edit, then the queue entry was deleted and the local row overwritten with the
   older server copy. `updateQueuedCreate` existed for exactly this case and was defeated by the
   flush deleting the row it had patched.
6. A list read computed before a create landed deleted that row on arrival: `createIds` was
   already empty (the flush removed the entry) and the row's `created_at` was the day it was
   made, not the day it synced.

**Decision.**

- **One annotation change is one exclusive transaction, queue entry first.** `store.ts` gains
  `commitAnnotationCreate`, `commitAnnotationEdit`, `commitAnnotationDelete` and the settled
  pairs `commitAnnotationSent`, `commitAnnotationGone`, `commitAnnotationRemoved`, all over
  `withExclusiveTransactionAsync` on its own connection (`withTransactionAsync` shares the
  connection, so a statement issued elsewhere can land between the two writes). The queue entry
  goes first in every direction: a process killed in between leaves an idempotent replay
  (ADR-0037) instead of a row no queue will ever send.
- **A pass carries the store's generation, and `reset` waits for the old one.** The provider
  keeps a counter `reset` moves *before* it awaits the in-flight flush and the writes tracked
  under the generation that just ended — a save, a position (stored by the reader or adopted
  from the library), a catalogue or annotation snapshot, a removal, an annotation change — and
  empties the store; every hook of that pass asks `isSameStoreGeneration` before it writes and
  drops its answer when the store moved. Each local write is tagged with the generation it
  started under (`TrackedWrite`), so the drain takes exactly the writes that could still land
  in the emptied store and not a write that begins after the bump, which belongs to the store
  being filled (`writesToDrain`, `drainBeforeReset`, `resetStore`). `save` checks the same
  counter after the download and re-checks the file after writing the row, but those checks are
  not what closes the race — the check only says the address had not changed when it ran, so a
  row it had already decided to write could still land after the store was emptied. Waiting for
  the whole write is what closes it.
- **The flush is attempted whenever there is a session and a store.** The platform's
  `isInternetReachable` is not evidence about the library, so `online` now means *the phone has
  a network* (`isConnected`), and the retry timer asks the queue rather than the platform. A
  request that really fails is a retryable `network_error`, and the queue keeps its entries.
- **A hook failure is this device's, never the library's verdict.** The flush classifies only
  the sender's own answer; a throwing hook leaves the entry queued instead of being read as a
  `4xx` and dropping the only copy of a note.
- **The queue entry is the owner's newest word.** Before settling a create the flush compares
  the entry that was sent with the entry queued now (`createPatchFromQueue`, note and colour —
  the only fields a patch can change, ADR-0037). A difference is sent as the `PATCH` it is; an
  equal entry is settled, and `commitAnnotationSent` clears the entry only when the copy queued
  now is still the copy that was sent (`newerQueuedCreate`).
- **An entry the library already holds replays as a patch, never as a second create.** The
  moment a create answers, the row is live on the library, so a newer copy that is still queued
  is marked `live` (`queue_create.live`, schema 2) *before* the derived `PATCH` is attempted.
  That order is the whole point: a `PATCH` that fails, or an edit that lands inside it, leaves
  an entry that the next pass sends as a patch. Replaying it as a create would not converge —
  `server/reader/repository.ts` updates on conflict only when the stored row is a tombstone, so
  a `POST` of a live id answers with the stored, older copy; the next pass would then see no
  difference, delete the entry and write those older words over the local row.
- **A refusal is kept, reported and never silent.** `onCreateDropped` removes the queue entry
  and **keeps** the row, marked unsent (`annotation.pending`), which `replaceAnnotations` now
  spares from a list read — the library does not have it and never will, so the list is not
  where it would come back. `flush()` returns the pass (`FlushAllResult`, with `stored`,
  `dropped`, `refused`, `superseded` and the depth still queued *after* the pass — the queues
  are counted once the annotations have drained, so a successful sync reports zero) and
  Settings' *Sync now* says how many the library refused, how many another device removed and
  how many are still waiting. A refusal is reported by what happens to it
  (`refusalsOf`): a refused create keeps its row here, a refused removal spends the entry and
  the annotation returns on the next read, and a refused position is discarded — the panel says
  which, because "stayed on this phone" is false for the last two.
- **A row a flush stored after a list read left is kept.** The result carries the creates it
  stored; the provider remembers them per book and the next list read protects them
  (`SyncedIds`), so a highlight that landed on the server while the read was in flight does not
  disappear from the phone.

**Rejected.**

- **A fourth table of queued patches.** A patch needs a row to patch, and the row it patches is
  the create still queued: the entry already is the patch, since `updateQueuedCreate` rewrites
  it. A second queue would be a second ordering to keep in step (ADR-0040's argument against a
  second tombstone table).
- **Marking a refused row with a new column.** The table already has `pending`, which means
  exactly *the library has not accepted this*; a refused row is that, permanently. A `refused`
  column and a card variant are a UI decision, and this one keeps the text without inventing a
  state the panel has no words for yet.
- **Deleting a refused row after a grace period.** The same argument ADR-0040 used against
  purging tombstones: no horizon is honest, and the cost is one row of ~100 bytes.
- **Waiting for a reachable-baseUrl probe before flushing.** A probe is a second request whose
  failure mode is the flush's own; a flush that fails is already cheap and retried.
- **Blocking `reset` on every write.** Only the annotation pairs need the exclusive transaction;
  a position is one row whose loss costs a page, not a note.

**Consequences.**

- A kill between two writes is now a replay, not a loss. The price is one extra connection open
  per annotation change — three to five statements on a table with tens of rows per book.
- The reader's *Not synced* badge now follows the row (`listUnsentAnnotationIds`), not only the
  queue, so a refused create keeps its badge and its text. `pendingCount` still counts the
  queue: a refused row is not waiting, and it is reported by the pass that refused it.
- Changing server while a flush or any local write is in flight waits for it (up to the request
  or download timeout) in exchange for never writing one library's position under another's
  book id. Waiting for the flush alone was not enough: a save that had already decided to write
  its row still landed in the emptied store and drew the old library's shelf again, so every
  local writer now goes through `tracked()` — `save`, `remove`, `saveProgress`,
  `reconcileProgress`, `rememberCatalogue`, `rememberAnnotations` and the three annotation
  changes — and a fire-and-forget shelf read can no longer land its catalogue row after
  `clearStore`. `resetStore` moves the epoch, drains the tagged writes and the flush, then
  empties the store, in that order (`resetStore`/`drainBeforeReset` are pinned in the suite). A
  write that starts once the epoch has moved carries the new generation and is not waited on: it
  belongs to the store being filled, so its row is legitimate (the practically unreachable
  window is a new save between the bump and `forgetServer()`, which the Change-server modal
  blocks). A save whose download finishes after the switch still deletes its own copy and writes
  nothing.
- `queue_create` gains a `live` column. `CREATE TABLE IF NOT EXISTS` cannot add one, so
  `schema.ts` adds it where the table's own column list does not find it (`pragma_table_info`)
  — idempotent on every open, on a fresh database and on a migrated one.
- `mobile/test/offline.test.ts` pins what a plain Node test can reach: the revision guard
  (`createPatchFromQueue`, `newerQueuedCreate`), the live replay (`queuedCreatePatch`), the live
  marking before the derived patch (against the fake store: an edit that lands inside the create
  survives it marked live and replays as a `PATCH`), the flush result shape
  (`stored`/`dropped`/`refused`/`superseded` and `refusalsOf`), a throwing hook not being
  classified as a library verdict, the reset epoch (`isSameStoreGeneration`) and its drain
  (`writesToDrain`, `drainBeforeReset`, `resetStore`: a write from before the bump is awaited,
  one that starts after it is not, and the store is emptied only once they have landed), the
  per-book `SyncedIds`, and `flushAllQueues` itself against a fake store — `sync.ts` takes the
  store as a parameter for exactly that, which is what caught the depth being counted before
  the annotations drained. The wiring left outside: React Native's own store, network flag and
  app-state events, and the SQL of `store.ts` (it imports `expo-sqlite` at module scope, so a
  Node test cannot load it); those are hand-checked on a device, and this ADR records the rules,
  not a claim that a test runs them.

---

## ADR-0074 — A commit is fsynced, and a backup is a snapshot, not a tar of a live WAL

**Status** Accepted · 2026-12-12

**Context.** Three defects came out of the same blind spot: nothing recorded how the database
survives a crash, or how it is copied. `openDatabase` ran
`journal_mode = WAL` beside `synchronous = NORMAL`, and nothing in `docs/*` or the README said so:
the README's file list mentioned "WAL, foreign keys" and stopped there. Under that pair SQLite
does not fsync the log at commit, so a commit is durable against a process death and not against a
host reboot or a power cut — the writes since the last automatic checkpoint are simply gone, which
can be an evening's position, four highlights, or a `book` row whose content-addressed blob stays on
disk as an orphan nothing sweeps.

The clients spend that guarantee. Android deletes a queued create the moment the API answers 2xx
(`mobile/lib/offline/sync.ts`, `onCreateSent`), and the web reader treats `200` on a progress write
as stored. A lost commit is therefore lost on both sides with nothing to notice on reconnect: no
queue entry, no error, no row.

The third defect was the recovery story itself. The only documented backup was
`tar czf ... -C /data .` over the running volume, which walks `library.db`, `library.db-wal` and
`library.db-shm` at three different instants while the reader and the phone keep committing. A
restore whose WAL salts do not match the file it was archiving is treated as stale and discarded by
SQLite: the tarball looks fine and the tail of the writes is gone, silently, at restore time.

**Decision.**

- **`synchronous = FULL`, WAL kept.** One fsync per write transaction is affordable here: the
  owner is one person, progress is debounced 900 ms, and the box is a single-core VPS. WAL still
  buys what it was chosen for — readers never block the writer. The pragmas are pinned by
  `server/db.test.ts` so the level cannot drift back in silence.
- **Shutdown folds the log back.** `closeDatabase` runs `wal_checkpoint(TRUNCATE)` before closing
  (skipped for `:memory:`, which has no log), so a stopped server leaves one complete
  `library.db` and nothing to replay for the next boot. The test holds a second connection open
  across the close: SQLite folds the log back itself when the *last* connection goes, so without
  that reader the test would pass on a bare `close()` and the checkpoint could be deleted unnoticed.
- **A backup is a snapshot of the database plus the frozen files.** The README takes the database
  through SQLite's online backup API (`better-sqlite3`'s `db.backup`, already in the image) while
  the API keeps serving, then tars that file with `books/` and `covers/` — content-addressed and
  never rewritten in place, so they can be walked while the snapshot stands still. Stopping the
  container and copying the three paths is the other safe shape, and it is complete only because
  that stop was clean: a container that was killed or whose host lost power leaves its `-wal`
  beside `library.db`, so it has to be started and stopped cleanly (which replays and folds that
  log) before anything is copied. A restore is verified by reading the archive back: `gzip -t`
  over the whole stream first (a transfer that stopped early fails there), then `pragma
  integrity_check` on the database the tarball carries. The live database is never the thing
  measured, or the check could not fail on a bad archive.

**Consequences.**

- A write the API acknowledged survives a power cut: the phone's copy is gone only after a commit
  that is on disk. The cost is one fsync per write transaction, measurable on the import path and
  invisible on progress writes (about one a second at worst, already debounced).
- WAL files no longer accumulate across restarts, and a `library.db` copied from a stopped
  container is whole. A tar taken while the server runs is still not a backup: it reads a file and
  its log at different instants, and the README now says why instead of recommending it.
- The recipe stays inside the shipped image: no `sqlite3` CLI, no second container, no dependency.
- Nothing in the client's sync contract changes; finding 2's alternative (a server-side
  confirmation so the phone could keep its copy until it can re-derive the write) is unnecessary
  once the commit is durable.
## ADR-0075 — A blob is deleted only when no row names it, and an orphan is reclaimed by a pass

**Status** Accepted · 2026-12-13

**Context.** `docs/ARCHITECTURE.md` promises that the data directory is exactly the library. Three
code paths quietly broke that, and none of them reported anything.

The upload renamed its bytes onto a content-addressed path (`books/<xx>/<sha256>.<ext>`) *before*
it inserted the row, and only a `SQLITE_CONSTRAINT` was treated as "the bytes are already a book's".
Any other failure fell through to the cleanup line and unlinked that path. The same 89 MB PDF posted
twice — two tabs, a client retrying a slow upload — reaches `moveIntoPlace` with one digest: request
A's insert commits, request B's insert then fails for a reason of its own (`SQLITE_FULL` on a 2 GB
volume, `SQLITE_IOERR`, a timeout past `busy_timeout`), and B deletes the file A's row points at.
The loss is permanent because the dedupe is what follows: a re-upload stops at `findBookByHash`,
answers `duplicate: true` and writes no bytes, so `GET /api/books/:id/file` answers 404 for ever and
the only repair is deleting the row by hand.

`covers:cap` rewrote the library while the server served it. It read every row once, read and
re-encoded the files, and then ran an unconditional `update book set cover_path = …,
custom_cover_path = …, cover_version = cover_version + 1 where id = ?` — no comparison against what
it had read, `await`s in between. An owner uploading a jacket in that window had it silently
reverted: the pass wrote a capped copy of the *old* picture and pointed the row back at it, bumping
the version so the client dutifully re-fetched, while the owner's file was left as an orphan. The
same pass wrote directly onto the live path, so a `GET /cover` during it could read half a JPEG.

`removeFiles` turned every unlink failure into success. `DELETE /api/books/:id` commits its
transaction and only then unlinks, so a volume remounted read-only, a permission changed by a
restore, or `EIO` left the bytes on the volume while the route answered `204`. A crash between the
commit and the unlink does the same. Nothing ever looked: no `readdir` over `books/` or `covers/`
existed anywhere in `server/`. On a small VPS a few of those are what an import runs out of room on
— and `ENOSPC` is one of the errors that ran the destructive path above, so a silent leak turned
into a lost book.

**Decision.**

- **A request deletes only a path no row names.** On any failure after the rename, the upload asks
  `findBookByHash` for its digest and answers the existing book as `duplicate: true` when one is
  there; only a digest the table does not carry is unlinked. The roles are the same for every
  error, not just a constraint: a path is content-addressed, so "my bytes" and "its bytes" are the
  same file. The cover written beside it follows the same rule (it can only be unreferenced when
  no row carries the digest).
- **An unlink that is refused is reported.** `removeFiles` returns the failures that are not
  `ENOENT` — a missing file is still the desired state — and every route logs them at `warn` and
  still answers what its transaction decided. A `500` after a committed delete would report a
  removal that happened as one that did not.
- **The cap pass updates the row it read, or leaves it.** The row's pair is re-read before anything
  is written, and the `update` is conditional
  (`where id = ? and cover_path is ? and custom_cover_path is ?`; SQLite's `is` is the null-safe
  comparison a column that may be null needs). `changes === 0` means the columns moved under the
  write: the row is left as the owner put it, the report counts it as skipped, and what the pass
  wrote is removed again — unless the row still names that path, which it does when the extension
  did not change and only the owner's column moved: there the capped bytes are the honest
  outcome and deleting them would take a book's own cover. Files are written through
  `replaceBytes`, which stages in `tmp/` and renames, so no reader ever sees a half-written
  jacket.
- **`npm run gc` is the pass that looks.** `findOrphans` reads `books/` and `covers/`, subtracts
  every path the table stores and answers what is left, with its size. It reports by default and
  deletes only with `--delete`, and then only a blob older than `ORPHAN_MIN_AGE_MS` (15 min): an
  import renames its bytes into place and inserts the row after, so a younger file may be a book
  that is not committed yet. The window it guards is milliseconds; the rest is slack.

**Consequences.**

- A failed upload can no longer take a committed book's file with it, and a duplicate answer always
  has bytes behind it: re-posting the same file is the repair, not a hand-written `delete from
  book`.
- The pass that remakes a cover under a new policy is now safe to run on a live server: an upload
  that lands mid-pass wins, and the run says how many it left alone. What it cannot do is see the
  upload coming — it writes the capped bytes first and takes them back, which costs one re-encode
  and, for a jacket capped in place, leaves the smaller file the row already names.
- A refused unlink is visible in the log and reclaimable, so a read-only volume shows up as a
  warning line before it shows up as `ENOSPC`. `npm run gc` is read-only by default because the
  table is the authority and deleting is the one irreversible thing here.
- `server/books.test.ts` pins the four: an insert that fails after the rename leaves a committed
  row's file (and the route answers `duplicate` with a readable file), `removeFiles` reports a
  non-`ENOENT` failure instead of swallowing it, the cap leaves a jacket whose columns moved under
  it (taking back what it wrote unless the row still names that path), and the gc listing names a
  blob no row carries while the book and its cover are not named.
- **What is not fixed.** A crashed upload can still leave a file in `data/tmp/`, which the pass does
  not scan; and a file deleted behind the server's back is a row with no bytes, which no pass can
  repair — `gc` removes what nothing names, it never invents a file.

---

## ADR-0076 — A locator is painted only where its context is unique

**Status** Accepted · 2026-12-11 · amends ADR-0072's locator-matching half

**Context.** ADR-0072 promised that a locator annotation is painted by finding its selected text
"with `before`/`after` as context" and that a row is "never painted on the wrong sentence".
The implementation delivered neither: `locateTextRange` read `before`, concatenated it with the
highlight, and took `indexOf`'s *first* hit; `after` was declared on the type and never read. A
locator is only as precise as the text is rare, and prose is not rare: a refrain, a repeated
dialogue line, two identical list items in one XHTML file, or a fixture that rotates four
sentences all put the first occurrence somewhere other than the passage the owner marked. In
practice the phone's `before` is a slice capped at 200 characters and may be dropped entirely by
`serializeLocator` when the JSON would pass the route's ceiling, so the fallback — the bare
highlight — is the common case, not the edge one.

The consequence was quiet and destructive. The derived CFI is cached per annotation id, so the
row was painted on the wrong sentence for the whole session and *go to* landed there; the owner
would edit or delete a passage the row did not mean, with nothing on screen to say the mapping
was a guess.

**Decision.**

- **A locator is placed by its context or not at all.** Candidates are every occurrence of the
  normalized highlight in the section's text. The tightest context the locator carries decides:
  `before`+`after`, then `before`, then `after`. Exactly one surviving candidate is the passage;
  more than one means the context did not choose, and a tie in the tightest matching tier is not
  loosened — loosening only adds candidates.
- **No context is no answer for a repeated phrase.** With neither `before` nor `after`, only a
  highlight that occurs once in the section is painted. A repeated one returns `null`: the row is
  listed, labelled *From Android*, and *go to* falls back to `locations.totalProgression` and then
  to the chapter href, exactly as ADR-0072 says a row that cannot be placed behaves.
- **The seam belongs to neither string.** `before` and `after` are normalized apart from the
  document, so the whitespace the document has between a context and the passage is dropped from
  the context's edge. Each comparison tolerates that single space — nothing else; a normalized
  match elsewhere is still a match.

**Consequences.**

- A locator whose text repeats and whose context cannot pick one is listed and unpainted. That is
  a visible regression in coverage for a row the phone stored with no context, and it is the
  honest half of the trade: an unpainted row is recoverable (the panel still reads, jumps by
  fraction and lets the owner edit or delete it), a wrong paint is not — it invites an edit to
  somebody else's sentence.
- Nothing is written to the server: the CFI is still derived in memory, so a book edited outside
  the library falls back to the fraction instead of carrying a stale mapping.
- `e2e/app.spec.ts` extends the locator scenario: a row whose context names paragraph 37 of the
  fixture lands there (the first hit of its sentence is the opening paragraph), and a row whose
  phrase repeats with no context lands on its `totalProgression`, not on the first hit. Painting
  itself is not observable from the page — the engine holds a closed shadow root — so the
  readout after *go to* is what proves which occurrence the derived CFI named.

---

## ADR-0077 — `section` is the spine index in both dialects

**Status** Accepted · 2026-12-12 · amends ADR-0066

**Context.** ADR-0066 said `fraction` and `section` "mean the same thing in both dialects",
but only `fraction` did. The web writes `detail.section.current` from foliate, its spine index;
the phone passed the locator through `sectionIndexForLocator`, which matched the href against
`event.positions` and returned that entry's index. Readium reports one position per position,
not per resource, so on an EPUB of ~200 positions the first page after chapter three answered
140. The column is shared, so any future consumer of `progress.section` — a go-to-chapter, a
resume that falls back from `fraction` — would land on a wrong place for every phone-written
row, and the phone's own annotation card already said `Ch. 140` for a highlight in chapter
three.

**Decision.**

- **The phone derives the reading order from the positions it is given.** Readium's
  `PublicationReadyEvent` carries no spine list, but its positions are in reading order, so the
  distinct hrefs (fragment aside) in first-appearance order are the spine's own ordinals.
  `readingOrderForPositions` builds that list and `sectionIndexForLocator` answers a resource's
  ordinal in it, falling back to 0 for a resource the positions never covered.
- **The position index keeps its own name.** `positionIndexForLocator` is what the old helper
  actually computed; it is retained for the one place it is correct — a PDF, whose positions
  are its pages inside a single resource — and it never goes on the wire for an EPUB.
- **`sectionForLocator` is the wire rule.** The field is a spine index for an EPUB and a page
  index for a PDF, as `shared/reader.ts` states; progress capture and every label go through
  that one function, so a PDF page number does not become a spine index of 0.

**Consequences.**

- A spine item that carries no positions is absent from the derived order, so indices after it
  shift by one relative to foliate's. Readium exposes nothing better to match against, the shift
  is stable for a given book, and it beats a position count off by two orders of magnitude.
- Rows already written by the phone keep the numbers they were written with. Nothing reads
  `section` back today, and a locator row's place is its locator, not its section, so no
  migration rewrites them; the field is corrected from the next write onward.
- `mobile/test/reader.test.ts` pins both meanings: a locator maps to its resource's ordinal and
  not to its index in the positions list, an unknown href answers 0 without throwing, and a PDF
  still labels its pages.

---

## ADR-0078 — A note body is ordered by its capture, like every other reader write

**Status** Accepted · 2026-12-13 · amends ADR-0023 and ADR-0040 · closes the update half of *Two
offline readers converge by id, and a delete leaves a tombstone*

**Context.** ADR-0040 defines convergence for "an annotation … on the same capture time": a create
carries `createdAt`, a delete carries `deletedAt`, and both are ordered against the tombstone. The
one write the owner makes with their own prose had no capture at all. `PATCH /api/books/:id/annotations/:id`
took `{ note }`, ran `update annot set note = ?, updated_at = ?` with no comparison, and stamped
`updated_at` with the server's arrival clock.

Both clients edit from a row they fetched when the book was opened. The desktop reads the
annotations once, the phone holds the same rows in SQLite, and the editor is pre-filled from that
copy. So the sequence is ordinary: the phone opens at 09:00; the desktop edits the note at 10:00;
at 10:05 the phone saves an edit written against the 09:00 text. The patch has nothing to be
compared against, so it wins — the desktop's text is gone from the only copy (there is no history
table), and the row now looks newer than the note it holds. Neither device is told, and the phone's
next open shows the older wording as if it were the latest. This is the silent overwrite ADR-0040
closed for creates (the revival gate) and deletes (the tombstone stamp), left open for the field
that carries the owner's own words.

**Decision.**

- **A patch carries the client's capture, in the same field name a position uses.** `PATCH` accepts
  an optional `updatedAt` (ms), the moment the edit was saved. Omitted means an older shell, and
  last-write-wins, exactly as it does for a `PUT` progress.
- **A patch also carries the row version it was written against.** `baseUpdatedAt` is the
  `updatedAt` the editor was opened with — the field the client already holds, not a new one on the
  wire. The capture dates the *save*, so a dialog opened at 09:00 and saved at 10:05 sends a 10:05
  capture and would outrank a 10:00 edit it never saw; a base older than the stored row is that
  draft, and it is refused. The base is compared against `updated_at`, which is the server's own
  clock on both sides of the comparison, so no client clock and no skew enters it.
- **Migration 16 adds `annot.captured_at`,** the capture of the content the row holds. It is not
  `created_at` (when the row was made) and not `updated_at` (the server's clock when it changed):
  it is the one value a second device's patch can be compared against. `NULL` means the writer
  carried no capture — a legacy row, or an older shell's write.
- **The guard is strictly newer, and a refusal writes nothing.** The update runs
  `where ? is null or captured_at is null or ? > captured_at`; a patch captured at or before the
  stored capture matches no row, and the route answers `200` with the stored row and
  `applied: false`. It is the same shape as a position's refusal (ADR-0023), for the same reason: a
  refused write is news, not an error, and the losing client adopts what the library keeps instead
  of retrying. The base check is a second conjunct of the same statement — a patch either lands
  whole or changes no column, `updated_at` included, so the stored row is byte-identical after a
  refusal.
- **A create dates the content it wrote.** `POST` stores its `createdAt` capture in
  `captured_at` too, so a note sent in the create body cannot be overwritten by an edit captured
  before the row was made. A create that carries no capture leaves it `NULL`: it was stamped with
  the server's clock, and comparing a client capture against a server stamp is the mistake
  ADR-0023 exists to prevent.
- **An uncaptured patch keeps the stamp it finds.** Its content has no age of its own, and writing
  `NULL` would drop the stamp the row already carries: the row would then claim no age at all and
  accept *any* queued capture, including one it had already beaten. Keeping the old stamp is the
  conservative reading — the content is at most as new as the row it replaced — and the column
  never goes from known to unknown. This differs from a position on purpose: a `PUT` with no
  capture clears `progress.captured_at` (ADR-0023) because a position is one value whose whole rule
  is last-write-wins; an annotation's stamp is an ordering every queued edit is compared against.
- **The note and the colour share one capture.** A patch is one content edit; ordering its fields
  separately is the per-field last-writer-wins ADR-0040 rejected, and it would let a stale note
  ride a fresh colour.
- **A capture alone is not a patch.** The body schema requires `note` or `color`: otherwise
  `{ updatedAt }` would move the row's ordering forward without changing a word and mask the next
  real edit.
- **The clients send the base they read and the capture they save with, and adopt the answer.** The
  web reader and the phone stamp `Date.now()` when *Update note* is pressed (not when the text was
  first shown) and send the `updatedAt` their editor was opened with as `baseUpdatedAt`. When
  `applied` is false they replace their row with the one the answer carries and leave the editor
  open with the owner's text in it, rebased on the row that stands: nothing typed is lost, and the
  next Save is a genuine later edit. The notice lives *inside* the editor — a toast paints under
  the overlay it is open in — and says the note was saved on another device first, so the kept
  version stands unless the owner saves again. The phone's offline path is unchanged for a note
  whose create is still queued — that patch is applied locally and never reaches the server — and
  it sends the base of a row it holds from the library, whose `updatedAt` is the server's.

**Rejected.**

- **An `If-Match`/`ETag` precondition and a `409`.** A base check belongs in this PATCH, but not as
  an HTTP precondition answered with an error: `409` reads as "this request was wrong" to every
  client and to `reportAnnotationError`, when the owner's edit was well-formed and simply written
  against an older row, and a version header carries no capture to order a patch that has no base.
  The base travels in the body, the answer is `200` with the stored row and `applied: false`, and a
  client that cannot send it (an older shell) keeps last-write-wins.
- **Ordering only the note, with its own column.** Two clocks on one row for two fields the editor
  writes together, and a conflict the repository would have to resolve field by field.
- **Comparing against `created_at` instead of a new column.** A create and an edit are different
  events on the same row; `created_at` is immutable by design (ADR-0047's cursor is built on it),
  so it cannot also record when the body last changed.
- **A server-side merge or a history table.** There is one owner and one prose field; the newest
  capture is the whole policy, and a history is a feature, not a fix.

**Consequences.**

- An edit captured later wins wherever the two requests land, and the device that lost learns it
  from the answer instead of from a later reopen. What the two guards together cover is one row:
  an edit, or a draft written against an older row, is refused rather than merged, and the owner
  is told. What they do not cover is a merge of fields — the note and the colour are one base and
  one capture, so a colour change written against a row whose note already moved is refused whole,
  not applied per field. Two writers that read the same base and both save: the first lands, the
  second is refused and rebased, so the second's text is kept in its editor but not merged. A
  client that sends no base (an older shell, and any client before this ADR) keeps last-write-wins,
  and so does a row written before migration 16, until a captured patch gives it an age.
- Two device clocks that disagree resolve the way two positions already do: the later capture
  wins, so a device whose clock runs *behind* another's loses its edits on a row the other one
  wrote until its own clock passes that capture, and a create from a clock that is ahead dates the
  note it carried. The skew is the owner's own two devices, clamped to a day on the way in, and it
  is not a server merge to fix here.
- Rows written before migration 16 have no capture: their next captured patch applies, and an
  uncaptured patch leaves the column as it is (NULL for those rows). Nothing is rewritten.
- One nullable column, one branch in the update, and one optional wire field. `AnnotationResponse`
  is unchanged; `PATCH` answers the new `UpdateAnnotationResponse`, and a client talking to a
  server from before this ADR reads `applied ?? true` and behaves as it did.
- `server/reader.merge.test.ts` pins the cases: a patch captured before the stored one is refused
  with the stored row, a draft based on an older row version is refused even with a newer capture
  and the row is byte-identical afterwards, a stale base with nothing to change is still a no-op,
  the adopted row is a base that lands, a patch with no base (or no capture) keeps last-write-wins
  and keeps the stored stamp, a tie does not move the row, and a patch on a tombstone still answers
  `404` whatever its capture or base.

---

## ADR-0079 — The store knows its server, and change-server is not how a write is lost

**Status** Accepted · 2026-12-13 · amends ADR-0065's *Change server*, makes ADR-0039's saved-book
promise true, narrows gap 4 in `docs/ARCHITECTURE.md`

**Context.** ADR-0065 decided that **Change server** resets the Android store, "because the rows
belong to the server that minted them", and ADR-0073 made that reset safe against a write that was
still in flight. Four things were read against the code and all four held.

1. The reset was reached without ever asking what was still queued. `SettingsScreen` called
   `offline.reset()` and `forgetServer()` in a `finally`, so a highlight, a note or a position
   captured with the network down was deleted from the only place it existed — even when the
   library was reachable at that moment and the write could have been sent. The confirm text
   warned only about downloaded books.
2. Nothing in `library.db` said which server its rows belonged to. `saved_book`,
   `catalogue`, `position`, `queue_create` and the rest are keyed by the server's integer book id,
   and the database has one name for the whole app. Ownership was inferred at runtime from
   `baseUrl`, which is `null` when the stored address fails `validateBaseUrl`, and the reset's
   failure was swallowed (`catch {}` in Setup, `finally` in Settings). An address change with a
   locked or busy store then left the queues alive, and the provider's *session landing* flush
   posted the previous library's book ids at the new one: a stale capture overwrote a book's saved
   position, a create attached to whatever book now held that id or was refused.
3. The catalogue prune kept the newest `CATALOGUE_LIMIT` rows with no exemption for
   `saved_book`. ADR-0039 justified the bound *because* "a book saved for offline reading is
   written into it as it is saved" — the write happened, the prune did not honour it. Past 1000
   newer books the saved book's row went while its 200 MB stayed in
   `documentDirectory/books/`, and `ReaderRoute`'s offline fallback needs the row: the owner got a
   network-error sentence.
4. The copy was a union, merged by id, and pruned only by age. A book deleted on the desktop never
   left it, so a cold offline boot still offered the dead id, and every annotation queued for it
   was refused by the server. (The refused row itself is kept since ADR-0073; the *shelf* still
   offered the book, which is the other half of the problem.)

**Decision.**

- **The store records its origin.** `schema.ts` (schema 3) adds one `meta` row, `origin`, holding
  the address of the server whose book ids and queues the rows carry; `store.getStoreOrigin` /
  `putStoreOrigin` read and write it, and `clearStore` empties it with everything else. The address
  comes from the session's stored address, not from a screen's in-memory copy: `session.tsx`
  exposes `storedAddress` (the normalized address when it validates, the raw one when it does
  not), and the provider claims an unclaimed store with it. `offline.origin()` reads the row for
  the Change-server screens and claims it with **that same stored address** — the raw string when
  this build cannot validate it, because an unreadable address still names the server the rows
  came from — so a store that has not finished loading, or one from before this ADR, cannot pass
  for a fresh one. What an unclaimed store gets is a claim, not a guess: it is written under the
  address the phone holds at that moment, whatever that is, and a store whose address is null
  stays unclaimed and is claimed by the next address the phone stores. An address this build
  cannot validate claims the store too, but nothing is sent for it — the flush needs a validated
  base URL — and the Change-server gate still runs against the claimed address before the store is
  emptied.
- **Only a reconciliation that finished is remembered.** The provider's `reconciledRef` is set
  after `reconcileStore` answered anything but `failed`, never before the claim. A locked or busy
  store at boot therefore leaves the address unsettled, and the claim is retried — by the next
  flush (which calls the same claim when the origin is still unknown), not only by a remount. The
  price of the old order was a single transient store error silencing every pass, the 30 s timer
  included, for the life of the process.
- **The origin decides replay from reset.** `originVerdict(stored, address)` answers `claim`
  (nothing recorded: the stored address becomes the origin and the queue is theirs), `same`
  (replay) or `foreign` (another library: never replay — a flush is refused until the store is
  replaced). The provider's flush asks the same question, so a pass can only post to the server the
  rows were written for. A `foreign` verdict at boot is the backstop for an address changed outside
  the gate (a restored keystore, a store from before this ADR); the gate is the normal path.
- **Leaving a server flushes what belongs to it, or refuses.** `leaveServer` counts the queue; if
  anything is waiting it runs one flush and clears the store only when nothing is left. Otherwise
  it answers `refused` and the screens keep the address, the routes and the token. Settings says
  how many changes are waiting and *Sync now*, and Setup says which address they could not reach.
  A store error during the reset also blocks the change instead of being swallowed. The screens
  reset **before** storing the new address, so a crash in between leaves the old address with an
  empty store rather than a new address with the old rows.
- **The refusal has one way out, and the owner takes it by name.** A library that is gone — the box
  destroyed, the address lost — can never drain its queue, so a refusal with no exit would lock
  the phone to a server that does not exist: Setup would keep telling the owner to connect to an
  address that no longer answers. `leaveServer(steps, { discardPending: true })` skips the count
  and the flush and goes straight to the clear, and `reset({ discardPending })` passes it through
  only from a confirmation that names the number. Both screens that can change the address offer
  it when the pass could not drain, beside *Keep them*: Settings' Change-server confirmation, and
  Setup's refusal alert — the second one matters because a phone whose library is gone may not be
  able to reach Settings at all, and the count comes from the refusal (`reset` answers
  `{ outcome: 'refused', pending }`) rather than from a stale screen value. Nothing else in the
  app takes that path; the default is still flush, then refuse.
- **A saved book is never pruned.** The rule moved out of SQL into `cataloguePruneIds` (pure, so a
  plain Node test pins it): the prune keeps the newest `CATALOGUE_LIMIT` rows **and every row
  `saved_book` names**, and deletes the rest.
- **A prune deletes in bounded batches.** One `DELETE … WHERE book_id IN (?, …)` bound a parameter
  per doomed id, and SQLite's ceiling on bound variables is a build property: 999 before 3.32,
  which is Android 12 and below, inside the `minSdk` 24 floor. A 1000-row prune failed there, and
  because it ran inside the transaction that was also storing the fetched page, a library that
  emptied and was re-imported made the walk store nothing at all, silently, on those devices.
  `catalogueDeleteBatches` (pure, `PRUNE_DELETE_BATCH = 500`) splits the ids so no statement can
  outgrow the oldest ceiling still in the field; every id lands in exactly one batch and no batch
  is empty.
- **A complete walk is authoritative.** `rememberCatalogue(books, walkedIds)` takes the
  whole-library walk the shelf made when a first-page request with no search, no chip and the
  default sort reaches its last page. The provider passes those ids into the same prune, so a
  catalogue row the walk did not name belongs to a book the library no longer has and is deleted —
  still never a saved one. A search, a chip, a *Reading* shelf or a partial page passes nothing,
  and then only the limit applies.

**Rejected.**

- **Re-keying the queues to the new address.** A queued create carries a book id of the old
  library; there is no mapping to the new ids, and inventing one would put a highlight on whatever
  book happened to take the id. The queue is only meaningful to the server that minted it.
- **A `server` column on every table.** The store's rows are all one library's by construction
  (one database, one owner, one session), so one `meta` row answers the question the flush and the
  reset ask. A column per row would have to be written by every insert and could disagree with
  itself.
- **A refusal with no way out.** The first version of this ADR accepted the lock-out: an owner
  whose library was destroyed could not re-address the phone until a queue that can never drain was
  sent. That is not a price, it is a dead end — and in the unreadable-address case the advice
  ("connect to that library and sync") is impossible. The exit is the owner's own destructive
  confirmation naming the count, not a background retry, not a timeout: nothing may lose a write
  without a person choosing it.
- **Flushing in the background and resetting anyway.** A reset cannot wait for the owner to
  reconnect; leaving them with the old address and a sentence about the queue is the honest
  alternative, and one tap of *Sync now* later they can try again.
- **A server-side library generation for the walk.** It would make the copy learn about deletions
  without being walked to the end. It is also a wire field and a server migration for a bound of
  1000 rows on a personal shelf; the shelf already walks its pages, and the last page is a fact the
  phone has.
- **Classifying a create's `404` as its own verdict.** The row is already kept on a refusal
  (ADR-0073), which was the destructive half of this; the walk is what removes the dead book from
  the shelf. A distinct *this book is gone* label is a UI decision, not a second queue.
- **Deleting the dead book's positions and annotations with the catalogue row.** They are the
  owner's words and the only copy; ADR-0040's tombstone argument applies. They cost a row.

**Consequences.**

- A queued write survives an address change that cannot send it, and refuses the change instead.
  The owner who is offline re-addresses the phone once the library is reachable — or, when the
  library itself is gone, loses the queue on purpose: *Discard N changes and continue*, in the
  Change-server confirmation or in Setup's refusal, names the count, and only a person pressing
  it reaches `discardPending`. Nothing is discarded behind a retry, a sync or a timer.
- The store now has one more row and one more read on load. A store from before this ADR has no
  origin and is claimed by the first stored address, which is exactly what the devices in the field
  need on upgrade.
- A saved book whose catalogue row was pruned by an older build before this ADR is not repaired by
  it: the row is gone, and only a reachable library and a fresh save bring it back. The book is on
  the server, so that is one tap, not data loss.
- A restore of a *different* server database at the **same** address still looks like the same
  origin. Book ids can then mean other books; nothing in this ADR can see that, and the honest
  repair is still Change server (which resets) or a fresh import.
- `mobile/test/offline.test.ts` pins the rules a plain Node test can reach: the origin
  comparison, a reconciliation that failed leaving the store claimable (and the retry claiming it,
  with `same` writing nothing), a foreign store emptied before its claim, the leave-server gate
  (flush first, refuse when it cannot empty, never reset when nothing was queued) and its one
  destructive exit (`discardPending` clears without a flush), the prune's saved-book exemption, a
  complete walk deleting a dead row while an incomplete one deletes nothing. The prune's own
  statements are exercised through `prune.ts` — a module with no native import — against a fake
  transaction that refuses a statement past the variable ceiling, so the batching is pinned and not
  just the rule. The rest of `store.ts`'s SQL and the React wiring remain hand-checked on a device,
  as ADR-0073 records for its own rules.

---

## ADR-0080 — A cover write names the version it was decided against

**Status** Accepted · 2026-12-13 · amends ADR-0044

**Context.** A jacket has one slot and two writers. The owner's own image goes in through
`PUT /api/books/:id/cover` from `EditBookDialog`; a PDF's page one goes in through the *same* route
from the background paint `LibraryScreen` starts when an import carries no cover (ADR-0045).
Rendering that page over byte ranges (ADR-0033) takes seconds to tens of seconds on a slow link,
and both writes were unconditional last-writer-wins: `setOwnerCover` overwrote `custom_cover_path`
and returned the path it displaced so the route could unlink it (ADR-0075's rule, correctly
applied to a write that had no business happening).

So the sequence was ordinary, not exotic. The owner imports a large PDF; the paint starts; the owner
opens the new book, does not like the generated jacket they see, and uploads a JPEG of their own —
the dialog reports success. The paint finishes, PUTs, and the image the owner chose is gone from the
row *and* from the disk, replaced by page one, with the version bumped so every client dutifully
re-fetches the picture nobody asked for. The request that won was the one the owner never made, and
nothing anywhere reported it. The same hole was open to any second client: a stale upload always
won, and always deleted the file it displaced.

The wire already had the version — `coverVersion`, in every summary, in the cover URL and in the
`ETag` (ADR-0044) — so the client could always say which jacket its write was decided against. It
just was not asked.

**Decision.**

- **The write carries a precondition.** `PUT /api/books/:id/cover?coverVersion=N` says "the jacket I
  am replacing is version N". `setOwnerCover` reads the row and compares inside the same transaction
  as the update, so two writers cannot slip between the read and the write. A version that does not
  match is refused with `409 cover_conflict`: the row keeps its version and its picture, no file that
  row names is unlinked, and the bytes this request wrote are discarded (next bullet).
- **The field is optional, and that is the compatibility story.** No `coverVersion` is the
  unconditional write the route has always answered, which is what a client that predates the field
  — an older shell, the phone — sends. `shared/books.ts` types it as optional for that reason, not
  as an oversight.
- **A refused write takes only the bytes no row names.** The bytes are written before the row is
  touched (the row must never point at a file that does not exist yet), so a refusal has to discard
  what it wrote. The path is the image digest, which means the losers' bytes are very often the
  winner's: the same picture uploaded twice names one path. On a refusal the route asks `getCover`
  before discarding, and leaves the file alone when the row still names it — ADR-0075's rule, applied
  to the new refusal.
- **The background paint is the writer that defers.** `attachPdfCover` sends the version the import
  answered with and drops a `409` silently, the way it already dropped every failure but a `401`
  (which signs the owner out): the slot was filled by a decision the owner made, and page one has
  nothing to add to it.
- **The owner's explicit choice still wins, once.** `EditBookDialog` sends the version it is drawing
  and, on a `409`, re-reads the book and applies the image against the version that won. The race
  here is symmetric — a dialog open across a finished paint would otherwise refuse the picture the
  owner just picked — but only the owner's explicit write retries, and only once; the paint never
  does.

**Consequences.**

- An image the owner chose can no longer be erased, from the row and from the volume, by a write
  that was already in flight when they made it. The PDF whose slot was filled is left alone: the
  paint is refused and the picture that shows is the owner's image. Page one shows only when nobody
  filled the slot, which is the case the paint exists for.
- A second client (another machine, a reloaded tab) can no longer displace a jacket by arriving
  last: the edit dialog is told the version moved, re-reads the book and re-applies the picture it
  was already showing once, against the version that won. The owner is not asked in between — the
  dialog is an explicit choice and its picture is the one they picked — so the outcome is the same
  image, written against the current row instead of over an unseen one. The unconditional path
  still exists for clients that do not send the field, so the guarantee is opt-in per request —
  the honest shape, since an old client cannot be taught to read first.
- `server/cover.test.ts` pins the four: a stale write is refused and moves neither row nor file
  (leaving no new blob in `covers/`), a refused write does not unlink a path the winning row names,
  a current-version write replaces the image and removes the file it displaced, and a write with no
  version is still applied. `e2e/app.spec.ts` pins the two client writes in the browser: the paint a
  new PDF starts arrives with `?coverVersion=0`, and so does the dialog's upload of the jacket it is
  drawing (the version it drew, which is `0` in that test) — reverting either to the unconditional
  write fails the smoke suite instead of passing it.
- **What is not fixed.** `DELETE /api/books/:id/cover` has no precondition either, so a removal
  decided against an older jacket still removes the picture a write has since put there: the removal
  wins, the book falls back to the file's cover (the generated jacket, for a PDF), and nothing
  reports it. The field would be the same one, and no client sends it today. The background paint is
  not what undoes a removal: a removal moves the version, so a paint that was already rendering is
  refused like any other stale write, and page one returns only through a write that names the
  version in force — the owner's *Use page 1*, or the paint a later import of the file starts. A
  write with no version remains last-writer-wins by construction.

---

## ADR-0081 — A sign-out the server never saw is reported, not assumed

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

---

## ADR-0082 — The create clamp is spent at the first insert, and a bound cannot revive a tombstone

**Status** Accepted · 2026-12-14 · amends ADR-0040 · narrows ADR-0078's create half

**Context.** ADR-0040 orders a create against a tombstone with
`excluded.created_at > annot.deleted_at`, and floors the tombstone at the stored `created_at + 1`
so it always postdates the row it hides. Both stamps are client captures passed through
`captureTime(value, now) = min(value, now + 24 h)` — and `createAnnotation` recomputed that clamp on
**every** request, including a replay of a create that had already landed.

That is what the floor cannot survive. A phone two days fast makes a highlight offline; the queue
keeps its raw capture (`createRequestFromAnnotation` sends `createdAt` verbatim, because the entry
has to survive an answer that was lost). The create lands at `created_at = S1 + 24 h`, the answer is
lost, the owner sees the highlight on the desktop and deletes it, and `deleteAnnotation` floors the
tombstone at `S1 + 24 h + 1`. Half an hour later the queue replays the same entry: the same raw
capture, re-clamped against a later `now`, gives `excluded.created_at = S3 + 24 h`, which is greater
than the tombstone for any `S3 > S1`. The gate fires, `deleted_at` is cleared, the route answers
`201`, and the annotation the owner deleted is back on both devices. Every retry re-arms it: the
veto is not bounded by the day ADR-0040 assumed, it is defeated by any delay at all.

Two corrections to how the report first described it. The row was not re-stamped on each retry —
the update only runs against a tombstone, so a replay of a live row already kept its first
`created_at`; what drifted was the value the gate *compared*. And the residual ADR-0040 recorded
("a device a day ahead can still beat a delete made today") is not this shape: that accepts a fast
clock outranking a delete made while it is ahead. Here the same queued write outscores a delete that
was already floored above it, unbounded in time, which is the failure the floor exists to close.

**Decision.**

- **A capture the clamp touched cannot prove anything.** The gate counts a create only when its raw
  capture is inside the skew (`createdAt <= now + CAPTURE_SKEW_MS`). A clamped stamp reads "at least
  now + 24 h", and the `now` in that bound rises with the server clock, so two of them cannot be
  ordered and the later request always looks newer. The conjunct sits beside the existing "a create
  with no capture cannot revive": both say the same thing in the same place — a stamp the server
  cannot trust does not date a revival.
- **The clamp is spent at the first insert.** A create past the skew is still stored at the ceiling,
  and a replay still writes nothing, so the row keeps the stamp it was given. Nothing is re-derived
  on a conflict; after this, the only create that moves a stamp carries a capture the clamp trusts.
- **The revival rule is unchanged for a clock the clamp trusts.** A create captured strictly after
  the tombstone and inside the skew answers `201` and dates the row with its own capture. Only the
  unprovable case lost: a device more than a day ahead cannot revive an annotation it deletes. Its
  replay is refused with `409 deleted`, which the phone classifies as `superseded` and drops — the
  entry and the row go, so the write is not deferred until the clock agrees, it is gone. `ADR-0040`
  already made the same trade for an uncaptured create; this fix stops a *replay* from turning that
  refusal into a revival.
- **No migration and no wire change.** `created_at` is still the clamped create stamp, `409 deleted`
  still means "the library does not have it", and the gate gained one conjunct.

**Rejected.**

- **Refusing a create captured past the ceiling with `400`.** That is the offline highlight the
  queue exists to keep, and the write itself is fine dated at the ceiling — ADR-0023 accepted that
  for a position. What such a create cannot do is order itself, and the guard says exactly that.
- **Storing the raw capture beside the clamped one and comparing that.** A raw stamp from a clock a
  year ahead still outranks a tombstone floored an hour ago: the same defect with an extra column,
  and the column would be a client clock the server has no reason to trust (ADR-0023).
- **Comparing against the row's stored `created_at` on every conflict.** No create could ever
  revive: the tombstone is floored above that stamp by construction, so the undo ADR-0040 kept
  would be gone for every clock, not only the untrusted one.
- **A permanent tombstone.** ADR-0040 rejected it, and "delete the wrong highlight, then undo" still
  has to work for the clock the server can trust.
- **A shorter skew.** It changes how wide the window is, not the fact that a replay re-clamped
  inside it beats a delete made before it. The defect is the re-derivation, not the number.

**Consequences.**

- A replay from a clock beyond the skew answers `409 deleted` and the id stays deleted on both
  devices; the queue drops the entry as superseded, which is the outcome ADR-0040 already defined.
- One integer conjunct per create and no new column. Measured by `server/reader.merge.test.ts`: a
  create two days ahead is stored at the ceiling (asserted inside a `[before, after] + skew` window,
  as the delete clamp's test is), the replay answers `200` with the same `createdAt` and leaves the
  two stamps unchanged, the tombstone is `created_at + 1`, the replay after it answers `409` with
  nothing listed on either device, and a create captured after a delete from a trusted clock still
  revives with `201`. Without the conjunct that test fails at the replay with `201 !== 409`.
- What it does not fix, and says so: a device more than 24 h ahead is still dated at the ceiling, so
  a highlight it makes leads the book for a day. Its `PATCH`es are re-clamped the same way, but that
  guard compares against stored content, so a replay re-applies the same text, loses nothing and
  touches no tombstone. The owner's own two clocks stay the residual risk ADR-0040 recorded; the
  difference is that a queued create can no longer undo a delete.

## ADR-0083 — An annotation says where it is, never which reader made it

**Status** Accepted · 2026-12-12 · amends ADR-0066, ADR-0072, ADR-0076

**Context.** Two dialects share one shelf (ADR-0066), and each reader had been honest about the
limit of its own by labelling the other's rows. The web marked every locator row *From Android* and
gave it a place of `57%` or the locator's own `title`; the phone listed every CFI row as *Created on
the desktop reader*, said `Desktop` where the place should be, and offered no *Go to* at all, because
`locatorForAnnotation` answered `null` for anything that was not a locator. So a note was a different
kind of object depending on the device that happened to make it: the same sentence, in the same
book, in the same drawer — one card jumps, the other cannot.

The two facts the labels stood for are not equal. "The web cannot read a Readium locator" is a limit
of a string the phone chose, and the web had already stopped honouring it: since ADR-0076 the drawer
lists a locator row, finds its selected text in the section and derives a CFI in memory. "The phone
cannot read a CFI" is true of the *offsets* in it — character positions inside a layout Readium did
not build — but not of the whole string. A CFI opens at the package document and steps to the
spine's `itemref` list (`/6/N`, so `N = 2 * (index + 1)`) before it leaves the package at `!`. That
one step is the spine index, which is what `section` already means in both dialects (ADR-0066,
ADR-0077): the chapter. Everything after `!` is the part this engine cannot read; the chapter's
identity was in the prefix all along.

**Decision.**

- **Nothing on a card names the device that wrote the row.** `Annotation.origin` and
  `Annotation.jumpable` are gone from the sheet's `AnnotationsPanel`, and so is the fallback
  sentence it drew when a row could not be jumped to. What remains is what the owner acts on: the
  kind, the place, *Not synced*, the excerpt, the note, and *Go to page*.
- **A CFI is placed by its spine item.** `mobile/reader/readerLogic.ts` gains `cfiSpineIndex` (the
  `/6/N` step, assertions stripped, `null` for anything that is not one) and `locatorForCfi`, which
  maps that index onto the publication's reading order (ADR-0077) and answers the chapter's first
  position — the page, for a PDF, whose positions *are* its spine items. `annotationLocator` tries
  this reader's own locator first and the CFI's chapter second, so `annotationPlaceLabel` answers
  `Ch. 4` for every row, whichever engine wrote it, and `—` only for a row this copy of the book
  cannot place at all.
- **The phone's jump searches for the passage inside that chapter.** A chapter start is a better
  answer than a dead card but not the note's sentence, and the phone carries the one thing both
  engines agree on: the excerpt. `goToAnnotation` calls `ReadiumView.search` with its opening words
  (`searchQueryForExcerpt`: cut at a word boundary, at most 80 characters, refused when it would be
  a single word and so match every page), keeps the first hit sharing the CFI chapter's href, and
  jumps to it. No hit, an unsupported search service (a PDF), or a bookmark with no excerpt lands on
  the chapter's first position. A row this copy cannot place raises the reader's own failure banner
  instead of moving the page nowhere.
- **The web's locator rows are placed the same way.** `panelAnnotations` names a locator row's
  chapter through `locatorSectionIndex` on the section ids the engine already exposes, keeping the
  `Math.round(fraction * 100)%` string only for a locator whose resource this book no longer has.
  The jump is unchanged: the CFI derived from the selected text, then `goToFraction`, then the href
  (ADR-0076).
- **Nothing on the wire changes.** `dialect` stays, the string stays in `cfi`, and each client reads
  as much of the other's as it can. Painting is unchanged too: the phone still does not paint a CFI
  row, because a decoration needs a locator and a search per highlight on open is not a price this
  fix pays — the card no longer promises it.

**Rejected.**

- **Keeping the badge and only making the row jumpable.** The badge is the part the owner asked to
  be rid of, and it was never carrying a fact they act on: the phone on the same library is one
  device, and "which device" is the sort of provenance that belongs in the wire type, not in the
  drawer.
- **A CFI parser on the phone that resumes the exact offset.** After `!` a CFI is `/4/2/2/1:34` —
  child-node indices and a character offset in *another engine's* DOM, derived from *its* spine
  document. Readium has no node-addressed position to map it onto; the search is the mapping, and it
  uses the sentence the owner actually selected instead of guessing at a node.
- **Deriving a locator on the web when the row is created and storing it beside the CFI.** That is a
  new wire field, a new column and a backfill for every existing row, to buy an exactness the search
  already delivers for the card the owner taps. If a real CFI→locator map is ever wanted, the web
  knows `section` and `fraction` at creation time and that is the ADR to write.
- **Searching the whole publication instead of the chapter.** A repeated phrase (`ADR-0076`'s
  measured case) returns the first occurrence anywhere; the chapter is the only narrowing the CFI
  can prove, so a hit outside it is ignored on purpose.
- **Making the phone paint CFI rows by resolving each one on open.** One native search per desktop
  highlight per open, serialized through a single `SearchIterator`, in front of the reader's first
  page. Listing a row with its chapter costs nothing, and the passage is one tap away.

**Consequences.**

- One drawer, one card, one button — on both readers. A row's place is a chapter or a page on
  whichever device it is read, and *Go to page* works for every row in the list.
- Measured by `mobile/test/reader.test.ts` (plain Node): `cfiSpineIndex` reads `/6/4`, `/6/2[chap01ref]`
  and `/6/8[chap04;b=2]` as 1, 0 and 3, and answers `null` for an offset position (`/4/2/2:0`), an
  odd itemref ordinal, a bare locator JSON and an unterminated CFI; `locatorForCfi` lands a
  `epubcfi(/6/4!/…)` row on the second chapter's first position and a `epubcfi(/6/6)` row on a PDF's
  third page; a spine index past the publication answers `null` and its card says `—`; and
  `searchQueryForExcerpt` refuses one word while cutting a long excerpt at 80 characters.
- The web's side is covered by the existing `e2e/app.spec.ts` row: an Android locator's card now
  reads `Ch. 1` where it used to read *From Android*, and still jumps and paints.
- What it does not deliver: a CFI highlight is still unpainted on the phone (`docs/ARCHITECTURE.md`
  gap 6), and the jump there lands on the passage only when Readium's search can find its excerpt —
  a highlight whose text the book no longer contains lands on its chapter instead.

---

## ADR-0084 — A saved position reopens in its chapter, and the fraction only places the page

**Status** Accepted · 2026-12-12 · amends ADR-0066 and ADR-0072

**Context.** A position crosses the two engines as `{ cfi, dialect, fraction, section }`, and the
two engines do not compute `fraction` on the same scale. foliate weighs each spine section by its
**uncompressed** zip entry size; Readium 3.3.0's `EpubPositionsService` gives a section
`ceil(storedBytes / 1024)` positions from `ArchiveProperties`, which is the **stored (compressed)**
length. The same number therefore names a different chapter. In the fixture that pins this — 30,
10, 30 and 30 Readium positions against foliate's uncompressed shares of 10%, 45%, 10% and 35% —
the desktop's 0.50 sits inside section 1 on foliate's scale (10%–55%) and inside section 2 on
Readium's (40%–70%), and 0.67 is section 3 on foliate's (65%–100%) and section 2 on Readium's. On
the owner's books the worst case measured 7.3 points, about two chapters, and it is the report this
ADR answers: *"it sends me to 20% on the phone but it's not the same page, it sends me far away."*

Two smaller defects sit in the same path. `nearestPositionToFraction` answered the first position
when the scale said nothing: a list whose every entry carries `totalProgression: 0` (an older
client's or a hand-built list — Readium computes `(position - 1) / total`) makes every candidate
tie, and page one is "far away" by another route. And `fractionForLocator` wrote
`(position - 1 + progression) / positionsLength`, mixing a position index with a progression
relative to the resource, so the number the phone wrote was not the number
`nearestPositionToFraction` consumes; the phone's own position 4 read back as 5.

**Decision.**

- **`section` chooses the chapter; the fraction never does.** `section` is the spine index in both
  dialects and both engines agree on it (ADR-0077), so `resumeTargetFor(positions, saved, format)`
  takes the candidates whose `href` (fragment aside) is
  `readingOrderForPositions(positions)[saved.section]` and picks, among them, the position whose
  `locations.totalProgression` is nearest `saved.fraction` — the fraction now only places the page
  inside the right chapter. A PDF has one resource and one position per page, so its `section` is
  the page index on the wire (`positionIndexForLocator`) and the target is
  `positions[saved.section]`.
- **Every unplaceable section falls back, and nothing throws.** Empty positions is no target; a
  `section` that is not a finite non-negative integer, is past the reading order, matches no
  candidate, or names a page the document does not have answers
  `nearestPositionToFraction(positions, saved.fraction)`.
- **A scale that says nothing answers by proportional index.** `nearestPositionToFraction` keeps
  nearest-`totalProgression` (ties keeping the earlier entry) while the list carries at least two
  distinct finite values, and otherwise answers
  `positions[Math.round(clamped * (positions.length - 1))]` — never the first entry. One usable
  value is no scale either: it can only place itself.
- **`fractionForLocator` writes on the scale that reads it back.** `locations.totalProgression`
  (finite, clamped 0–1) comes first, so a whole-book position round-trips through
  `nearestPositionToFraction` exactly. The `(position - 1 + progression) / positionsLength` formula
  stays for a locator that carries no `totalProgression` — a selection locator, whose `progression`
  is relative to its resource — and a locator that carries `totalProgression` but no `position`
  never reaches the formula at all: the first field answers it.
- **The wiring stores the section beside the fraction.** `ReaderScreen` keeps a `resumeSectionRef`
  beside `resumeFractionRef`, set for a row this engine cannot open as a locator (a desktop CFI, or
  locator JSON that did not parse) and handed to `resumeTargetFor` in `handlePublicationReady`. A
  locator row still opens from its own locator as `initialLocation`, unchanged, and the arming
  rules that make an opening not a capture (ADR-0072) are untouched.
- **A legacy row may carry a position index in `section`.** Rows the phone wrote before ADR-0077
  hold the locator's index in the positions list, not its spine ordinal. They are not rewritten, and
  `resumeTargetFor` only sees a section on this path when the row is a CFI (always a genuine spine
  index) or a locator whose JSON did not survive; an index past the reading order falls back to the
  fraction, and the next capture corrects the field.

**Rejected.**

- **Keep resuming by fraction and hope the engines agree.** The scales differ by construction —
  compressed against uncompressed bytes — so they cannot agree, and the 7.3-point measurement is
  what the hope costs the owner: a chapter or two away from the page they were reading.
- **Jump to the chapter's first page.** The right chapter is not enough: two resumes minutes apart
  inside one chapter would land on the same page, and the owner would report being sent back instead
  of far away.
- **Store both fractions on the wire, one per engine.** Two fields named `fraction` are two truths
  to keep in sync, and a client still cannot compute the other engine's scale; the section already
  answers the chapter, and one fraction places the page inside it.
- **Trust `totalProgression` alone and ignore `section`.** A stored whole-book progression was
  written on the *other* engine's scale too, so it names a chapter no better than the fraction does;
  only the spine ordinal is shared.

**Consequences.**

- A saved position reopens in the chapter `section` names whenever the positions list reports that
  spine item (see *What is not fixed*). The page inside it is the nearest
  position on Readium's scale to the fraction, so that choice is at most one position away from the
  value it was given and never a chapter away; a fraction the phone wrote reopens on the exact
  position it came from, because `fractionForLocator` now writes the scale this reads. A fraction
  written on foliate's scale can still be a little off inside the chapter — it is a different
  measurement — but it no longer moves the reader across a chapter boundary. A fraction past that
  chapter's own Readium range, which is what a foliate-scale fraction can be, lands on the
  chapter's edge instead: the right chapter and the wrong page, never another chapter.
- `mobile/test/reader.test.ts` pins the ten: section beats fraction in both directions, the page
  inside the chapter, a PDF page and its fallback for a bad index, an unplaceable section falling
  back to the fraction, no positions, the all-zero scale answering by index, `totalProgression`
  preferred over the mixed formula, the round trip, a fraction past the chapter's own range
  landing on its edge, and the selection locator's fallback.
- **What is not fixed.** The web resuming a locator row by `goToFraction` is the other half of the
  same defect and is the next branch. And a pre-ADR-0077 phone row whose `section` is a position
  index keeps that number until it is written again.
- **What is not fixed: the reading order is derived, not the spine.** `readingOrderForPositions`
  names the distinct resources *the positions list reports* (ADR-0077), so an ordinal is shared only
  while that list covers the spine one entry to one. A spine item the list does not report — an
  entry whose stored length yields no position under the `ceil(storedBytes / 1024)` rule above, or
  one the spine lists twice, which the derived order dedupes — shifts every later ordinal. A
  `section` that lands on such a shift is placeable, so nothing falls back: `resumeTargetFor`
  answers the resource that index now names, further on than the chapter the owner meant, and only
  a publication whose positions and spine already agree says which chapter that was.

---

## ADR-0085 — An opening is not a capture, and the rule is a tolerance, not a key

**Status** Accepted · 2026-12-15 · amends ADR-0072

**Context.** ADR-0072 promises that opening a book writes nothing, and the phone kept that promise
with three refs and a timer: a `publicationReady` gate, a set of opening keys, a `lastWrittenKey`
seeded from the positions entry handed to `goTo`, and `armProgressAfterOpen`
(`mobile/reader/ReaderScreen.tsx`), which set `progressArmedRef` 1.2 s after the publication
reported ready. Three holes survived it, all in that rule.

First, **the landing was recognised by key equality.** `goTo` was handed a `Locator` out of the
publication's positions list, and the engine reports *its own* locator for where it landed:
Readium picks that number with `ceil(progression * (n - 1))`
(`EpubNavigatorFragment.notifyCurrentLocation`), so a jump to the last page of a resource comes
back as the neighbouring position. The key then never matched, the timer armed the open, and the
report was written as a fresh capture stamped `Date.now()` — which outranks the other device's row
on the server's forward-only capture guard (`server/reader/repository.ts`), the exact loss
ADR-0072 exists to prevent.

Second, **arming wrote.** The deadline armed the open and the current event fell through to the
write path, so a settle that arrived after 1.2 s was stored as the owner's capture. A timeout is a
second clock nothing consulted: it could arm between two reports, and the report after it was
indistinguishable from a page turn.

Third, **no positions meant no resume target.** `resumeTargetFor` answers `undefined` for an empty
positions list, so the publication opened at its start, and the second distinct key the engine
emitted was written — the book's start, stamped now. "Is any of this a move?" was answered by
exact key, so it could only answer for the keys it had already seen.

**Decision.**

- **One pure decision: `openingVerdict(state, mark, clock)` in `mobile/reader/readerLogic.ts`.**
  The state is `{ ready, armed, openingKeys, resumeTarget, resumeOf, lastWrittenKey, startKey }`,
  the mark is the reported locator's `{ key, href, position, totalProgression }`
  (`markForLocator`), the clock is `{ now, deadline }`. The answer is
  `{ reason, arm, remember, write }`, and **only `write` creates a capture**: `arm` accepts moves
  from here on, `remember` records the key as the place accounted for. `ReaderScreen` applies the
  three and nothing else, so no branch of its own can write where the rules said not to.
- **The resume landing is a place, not a key.** `sameOpeningPlace` matches the target and the
  report by equal key, or by the same resource and a `locations.position` within one, or by a
  `locations.totalProgression` within one position's share (`1 / resumeOf`) — the whole-book scale
  needs no resource, which is what catches a neighbour across a chapter edge. `resumeOf` is the
  positions count the state carries for exactly this. A locator carrying neither number (a
  selection-shaped mark) is compared by key and never throws.
- **Nothing writes before the publication is ready, or while the open is still waiting.**
  Before `ready` every report is the engine laying the book out; after it, a key the opening
  emitted is the engine settling again; and while the clock is inside `[openedAt, deadline)` a
  report that is not the landing is the engine's own. All three answer `opening`: no arm, no
  write, and the caller adds the key to `openingKeys`, so a late repeat of it is caught as one.
- **Arming never writes.** The report that ends the wait — the resume landed (`resumed`) or the
  deadline gave up on it (`armed`) — arms the open, records the place, and writes nothing. The
  owner's capture is the next place reported, which is why a settle after 1.2 s can no longer be
  mistaken for a page turn.
- **The book's start is never a capture before the first write.** With positions, the
  publication's first position is the start key and an opening key; without them `startKey` is the
  first key the engine reports. While nothing is accounted for (`lastWrittenKey === null`) a
  report of that key answers `opening`, so the start is not dated as the owner's newest position.
- **A repeat is not a move.** A report of the place already accounted for is `repeat`: a reflow, a
  settings change or the engine re-reporting its settle never bumps the capture time.
- **The deadline is read per report, not by a timer.** `PROGRESS_ARM_DELAY_MS` stays the window's
  length and `openDeadlineRef` holds the moment; `armProgressAfterOpen`, its `setTimeout` and the
  refs it wrote are gone. A clock with no callback cannot arm anything between two reports.

**Rejected.**

- **Arm on the first differing key.** It is the rule the old code had, and it writes the settle:
  the engine reports the start, then the place it actually opened at, and *differing* is true of
  both.
- **Write on every relocate and let the server sort it out.** The server orders captures
  forward-only, so a settle stamped `Date.now()` wins over the other device's row by being later,
  not by being right. The guard is a tie-breaker; it cannot tell a move from a settle, and giving
  it that job moves a reading-position decision into SQL.
- **Keep the timer and let it flip a switch.** A timeout that sets `armed` is a state change with
  no report behind it: the next report has to guess whether it is the settle or a turn, and the
  guess is exactly the hole above. A deadline the decision reads is the same information without
  the guess.
- **Widen the key instead of comparing places.** A key of `resource + position` is the same
  equality one level down; the report's position is the field that is already off by one, so the
  tolerance has to be on the number, not on its spelling.
- **Trust `totalProgression` alone.** It is a whole-book number and a report one position away can
  cross a chapter edge, so it needs no resource — but it is absent from a selection locator, and
  the position clause is what places that one.

**Consequences.**

- An open writes nothing, whatever the engine reports while it settles and however late its
  landing arrives. Progress begins at the first place the owner moves to after that, and a resume
  whose report names the neighbouring position arms the open instead of capturing the
  neighbourhood.
- What the phone writes stays comparable with the other device's row: a settle is never stamped
  with a newer capture time, so the server's forward-only guard keeps ordering real moves.
- `mobile/test/reader.test.ts` pins the six, under `/* ---- the open -- */`: a report one position
  away from the resume target on the same resource and one across a chapter edge both answer
  `resumed` without writing; an equal key does the same; the deadline's report — with `armed` set
  by a timer that no longer exists and with the clock alone — answers `armed`, arms and writes
  nothing; after arming a new place is a capture and the place accounted for is a repeat; with no
  resume target, two distinct keys at open are not captures and the start key is still not one
  long after the deadline; and a selection-shaped mark with no `position`/`totalProgression` does
  not throw, whatever `resumeOf` says.
- `mobile/test/reader.test.ts` and `npm run typecheck:mobile` are the mobile proof; nothing in
  `server/`, `app/` or the offline queue changed, because the bug was in when a position is called
  a capture, not in how one is stored.
- **What is not fixed.** A report after the deadline that is neither a repeat nor an opening key
  is a capture: an engine that settles for the first time *after* the open's window (a slow layout
  on a cold file, a publication whose positions were still computing) still dates that settle. The
  window is 1.2 s and the case is narrower than the three above — the settle has usually been
  reported once already, which makes it a key the caller holds — but it is not closed.
- **What is not fixed: a book with no saved position yet.** Its open has no resume target, so the
  first place reported after the deadline is the one that arms the open, and only the move after
  it is written. The row keeps the book's start for one report longer than the screen shows; the
  alternative — remembering the start as accounted for — is the third hole again.

---

## ADR-0086 — A locator reopens on its chapter; another engine's fraction never places it

**Status** Accepted · 2026-12-12 · completes the web's half of ADR-0084

**Context.** ADR-0084 settled the phone: a saved position reopens in the chapter `section` names,
and the fraction only places the page inside it. The web was left resuming the other dialect with
`await mounted.goToFraction(savedProgress.fraction)`, and the two engines do not compute that
number on one scale — foliate weighs a spine section by its **uncompressed** zip entry size,
Readium 3.3.0's `EpubPositionsService` by a resource's **stored (compressed)** length. Measured on
the owner's books the same fraction named a chapter one to two away, so the desktop re-opened a
position the phone had captured somewhere else entirely. A foliate-scale fraction a web row stored
before ADR-0084 is off in the other direction by the same amount.

The locator the row already carries has the material that does cross, and the web was reading it
for annotations. `app/lib/reader/locator.ts` holds `parseReadiumLocator` and
`locatorSectionIndex(ids, href)`, which matches a Readium href — relative to the package — against
foliate's section ids — relative to the zip root — exactly and then by path suffix. And the
locator's `locations.progression` is, by Readium's own interface, a fraction **of that resource**,
which is exactly the anchor foliate's paginator takes for a section.

**Decision.**

- **A new pure resolver: `locatorResumeTarget(locator, ids, section)` in
  `app/lib/reader/locator.ts`**, answering `LocatorResume` — `{ index, anchor }`, the shape
  `view.js`'s `resolveNavigation` returns and its `init` hands to `this.renderer.goTo(resolved)` —
  or `null`. The file stays pure: no DOM, no engine import, so the screen can ask it before it has
  an engine and the smoke suite can pin it without a browser.
- **The chapter is the href's; the ordinal is the fallback.** `index` is
  `locatorSectionIndex(ids, locator.href)`; when that answers `-1` the resolver takes `section` if
  it is a finite integer inside `ids` — the spine ordinal both engines agree on (ADR-0077) — and
  otherwise answers `null`, a row nothing in this book can place.
- **The place inside the chapter is `locations.progression`, clamped to 0–1, and `0` when
  absent.** Not `totalProgression`: a whole-book number was written on the other engine's scale
  too, so it names the chapter no better than the fraction does (ADR-0084), and
  `locatorTotalFraction`'s comment already says why it is not a jump target.
- **The resume is `await mounted.renderer.goTo({ index, anchor })` in `ReaderScreen`**, after
  `init`. It is not a new engine surface: `view.js`'s own `init`, `goTo` and `goToFraction` all end
  in `this.renderer.goTo(resolved)`. `mounted.goTo` cannot carry this shape — it resolves a CFI, a
  whole-book fraction or an href, and would try `book.resolveHref` on a `{ index, anchor }` object —
  and `goToFraction` is the call whose number is on the wrong scale. `FoliateRenderer` gains the
  `goTo` it always had, a page index and its place.
- **`goToFraction(savedProgress.fraction)` survives as the fallback, and only as that**: behind the
  resolver answering `null`, under its existing `fraction > 0` guard. It is all that is left for a
  row whose locator JSON did not parse, or whose href and ordinal both miss.
- **Nothing else moved.** The CFI branch, `progressArmed` and the arming rules that make an opening
  not a capture (ADR-0072), the phone, the server, `shared/` and the database are untouched: what
  changed is which engine call places a locator row.

**Rejected.**

- **Keep the fraction and clamp it into the chapter.** Clamping invents a scale nobody stored: the
  number is a whole-book position on Readium's weighing, and rewriting it into foliate's range
  answers with a page that looks considered and is wrong. The locator's own progression is the
  place the phone meant, in the chapter the phone meant.
- **Convert Readium's progression into a CFI and resolve that.** A CFI describes a position in
  foliate's own document tree and there is no honest mapping from another engine's fraction to one;
  building it would mean loading the section anyway, and then guessing at the page inside it. The
  renderer's anchor is the same idea with the engine doing the work.
- **Search the book for the locator's `text.highlight`.** That is what places an Android
  *annotation* (ADR-0076), and it is right for a passage: one sentence has to be found where it
  lives. A whole-book resume has no excerpt to find, and a book with no text on the page it opens
  (a cover, a plate) has nothing to search.
- **Trust `section` first and the href as the fallback.** The ordinal is the field that shifts: a
  spine item Readium's positions do not report moves every later one (below), and a row written
  before ADR-0077 holds a position index in the field. The href is a string this book can be asked
  about; it is the stronger witness.

**Consequences.**

- A locator progress reopens in the chapter its href names and lands on the page its own
  progression puts it on, on either engine's weighing: the fraction is no longer consulted at all
  for a row the resolver can place. The book still opens at the library's row and still writes
  nothing (ADR-0072) — the resume is one `renderer.goTo`, and the first capture is the first move
  after it.
- `e2e/app.spec.ts` pins it twice. The node-side row, `a locator's chapter comes from its href,
  never from the fraction`, holds the resolver's five: an href naming chapter three beats a
  `section` of 0; an href this book does not have falls back to `section`; an ordinal outside the
  spine (past its end, negative, fractional, or in a book with no sections) is `null`; the anchor
  is `progression` clamped at both ends and `0` when absent; `totalProgression` is never the
  anchor. The browser row, `a locator resume opens the chapter its href names, not the one its
  fraction does`, seeds the row the phone would write — `dialect: 'locator'`, `href` in the last
  chapter of the fixture, `section: 0` and `fraction: 0.01` (both naming chapter one, as a
  pre-ADR-0077 row does), `progression: 0.5` — opens the book, and asserts the engine's own
  heading is `Chapter 3` and the readout has passed 60%. With the fraction jump in place it opened
  on `Chapter 1`, which is what the red run showed.
- **What is not fixed: the shifted ordinal needs the href on the wire.** `readingOrderForPositions`
  derives the order from the positions list (ADR-0077), and a spine item that list does not report
  — an entry whose stored length yields no position, or one the spine lists twice — moves every
  later ordinal. The web now answers that with the locator's href, which is why this branch does
  not need the ordinal to be exact; a row whose href this book does not have still trusts the
  ordinal. Slice 3 puts the href on the wire for progress, so a row carries its own chapter to
  every client.
- **What is not fixed: a row with no locator JSON.** A `dialect: 'locator'` row whose `cfi` does
  not parse as a locator, or whose href and ordinal both miss, still resumes by `goToFraction` —
  the defect this ADR answers, kept as an honest last resort rather than widened into a chapter it
  cannot prove.
- **What is not fixed: the page inside the chapter is approximate.** The anchor is Readium's
  progression through the resource; foliate lays the same resource out at its own text size, so the
  page is the fraction's page and not necessarily the sentence's. It stays inside the chapter, which
  is what this branch promises, and a passage is placed by its text instead (ADR-0076).

---

## ADR-0087 — A position carries the chapter it sits in, and an ordinal is not the chapter

**Status** Accepted · 2026-12-12 · supersedes the limitation ADR-0084 records as *what is not
fixed*

**Context.** Both readers now resume by chapter (ADR-0084, ADR-0086), and on the phone that
chapter is `section`: a spine ordinal. The ordinal is **derived**, not read off the spine —
`readingOrderForPositions` (ADR-0077) names the distinct resources *the positions list reports*,
because Readium exposes no separate spine list. A spine item the list skips — an entry whose
stored length yields no position under `ceil(storedBytes / 1024)`, or one the spine lists twice,
which the derived order dedupes — moves every later ordinal down by one. `resumeTargetFor` then
answers a resource that *is* placeable, so nothing falls back: the saved `section` is confidently
one chapter ahead and no client can tell. The probe is a spine of `a, b, c, d` where `c` reports no
positions: the list is `a, b, d`, a stored `section: 2` names `d`, and the reader opens a chapter
past the one the owner was reading.

The material that does cross was already on the wire for a locator row and for annotations, but
never for progress: the chapter's **resource**. The two clients write it in the form each engine
has it — foliate a zip-root path from its section id (`OEBPS/text/chapter-3.xhtml`), Readium the
absolute URL its locator reports (`file:///data/user/0/…/OEBPS/text/chapter-3.xhtml`) — and
neither form is the other's string. `locatorSectionIndex` (ADR-0086) already matches those two
forms for annotations, and that is the rule a resume needed.

**Decision.**

- **`href` joins the position on the wire.** `ReadingProgress` and `SaveProgressRequest` carry
  `href?: string`, documented as the resource of the chapter the writer placed the row in, in the
  form its own engine has it. Migration **17** adds `alter table progress add column href text` to
  the server; the phone's SQLite schema reaches **4** with `href TEXT` on `position`, added through
  the file's `hasColumn` pattern so a device that already has the database gains the column rather
  than a second shape.
- **Each writer names the chapter in the form it has.** The web writes
  `mounted.book?.sections[section]?.id` — foliate's zip-root href — and omits it for a PDF, whose
  sections are numbered pages and whose `section` is already the page. The phone writes
  `hrefWithoutFragment(locator.href)` on every capture, so a PDF row carries its one resource
  harmlessly.
- **The row's href is the winning write's, NULL included.** The upsert assigns `href` exactly as it
  assigns `cfi`, so a winning write that carries none clears it: a stored href on a row another
  write has moved would name a chapter the position no longer points at. An older capture
  (`applied: false`) writes nothing, so the stored href stands. The route bounds it at 2048
  characters, cleans it like `cfi`, and omits it when blank.
- **A reader matches the href as a resource, never as a string.** `resumeTargetFor` takes the
  candidates whose href decodes to the same resource as the saved one: both percent-decoded, query
  and fragment stripped, a leading `./` or `/` dropped, compared exactly and then by suffix at a
  **path boundary** — `chapter2.xhtml` is the tail of `text/chapter2.xhtml`, never of
  `text/notchapter2.xhtml`. The href beats `section`: it survives a list whose ordinals shifted.
- **A resource the list does not report falls back to the fraction, not to the ordinal.** That is
  the case the ordinal is wrong about; `nearestPositionToFraction(positions, fraction)` answers,
  and the reader lands inside the book rather than one chapter past the chapter named. A row with
  no href keeps the ordinal exactly as before. A PDF keeps it either way: its every position is one
  resource, so an href places nothing there.
- **Nothing else moved.** The capture ordering, the forward-only guard, the tombstone rules, the
  arming rules that make an opening not a capture (ADR-0072, ADR-0085) and the offline queue's
  semantics are untouched. The queue stores the whole request as JSON, so it carried the new field
  without a change; the phone's position row keeps it, so a library row this device adopts does not
  lose its chapter.

**Rejected.**

- **Store the spine index and a spine list beside it.** A list of resources on every row is the
  book's spine by another name: it duplicates what the file already says, it is a second thing to
  keep in step when a book is replaced, and a reader still has to match the strings the two
  engines write. One href names one chapter on its own.
- **Normalise the two forms on the server.** The server never opens a book: its whole contract with
  a position is that the string is opaque and the row is a row. Resolving `OEBPS/text/ch3.xhtml`
  against Readium's absolute URL would mean parsing a publication's manifest inside a route —
  exactly the coupling ADR-0021 and ADR-0066 kept out.
- **Trust `section` and let the ordinal be right.** It cannot be: the derived order is built from
  what the positions list reports, and Readium does not report a spine item it gives no positions.
  A number that is confidently wrong is worse than a resource that is honestly absent.
- **Send a hash of the chapter's text, or its title.** A title is not an identity (two chapters may
  share one, and a translation never matches), and text hashing reads the whole resource for a
  question the path already answers.
- **Rewrite the phone's old rows.** Rows written before this branch have no href and keep working
  through `section` and the fraction; they gain the field the next time the owner moves in that
  book.

**Consequences.**

- A position written by either client names its chapter in a form the other can match, so a resume
  no longer depends on the positions list covering the spine one entry to one. The shift ADR-0084
  could only record is closed for a row that carries an href, and a row that does not keeps the
  known, bounded fallback.
- The ordinal stays, as the fallback for a legacy row and for a PDF, and keeps its ADR-0077 caveat
  with it: nothing here makes a derived number equal to a spine index.
- `server/reader.progress.test.ts` pins four: an href round-trips through `GET`; a write that omits
  it leaves no href on the row; a refused older capture keeps the stored one; a winning write that
  omits it clears it — plus the 2048-character bound. `mobile/test/reader.test.ts` pins four under
  `/* ---- resuming -- */`: a web-written zip-root href matching a position whose own href is the
  device's absolute path (percent-decoded, fragment and query stripped, and never across a `/`
  boundary), the `a, b, c, d` spine whose `c` reports no positions answering by the fraction and
  never `d`'s first position, the same row without an href still answering by the ordinal, and a
  PDF keeping its page whatever href it carries.
- **What is not fixed: the ordinal is still derived.** A row with no href — every row written
  before migration 17, and every write from a client that has not been updated — still resumes by a
  number the positions list can shift. It is corrected the next time that book is read by a client
  that writes the field.
- **What is not fixed: no positions is still no target.** The href names the chapter, and the
  phone still has to name a *position* in it for `goTo`; a publication whose positions have not
  computed, or computed to none, opens at its start whatever href the row carries. That is
  ADR-0084's first fallback, unchanged here.

## ADR-0088 — A save's answer never ends the selection the tap did not make

**Status** Accepted · 2026-12-15 · amends ADR-0057

**Context.** The PDF smoke row flaked once in four full runs: it selected the first spans of
page 2, waited 20 s for the palette, and the palette never appeared. It reproduced at **4 of 6
runs** of an isolated copy of the row (and at the first run of the row itself), so it was
instrumented with timestamps in `ReaderScreen`'s selection loop. Two orderings, one cause, both
quoted from the logs:

- **the answer before the read.** `mouseup 1 touch=false ranges=1 "Page 2…"` at t=7021;
  `clearer annotation saved bookmark epubcfi(/6/4)` at t=7021; `timer fired gen=1 now=1` at
  t=7031; `compute 1 ranges=0 collapsed=true spans=9` at t=7032; `read 1 null`. The generation
  was intact, the text layer was intact — nine spans — and the range had still been emptied.
- **the answer after the read.** `compute 1 ranges=1 collapsed=false spans=9`, `read 1 range`,
  `state range toolbars=1`, then `clearer annotation saved bookmark`, `state null toolbars=0`:
  the palette opened and was torn down.

Neither the read nor the helper was at fault. `saveAnnotation` ended **every** successful save
with `viewRef.current?.deselect()` and `setSelection(null)` — for every kind, including a
bookmark, which is a page mark and never came from a selection. `deselect()` is `foliate-view`'s
`removeAllRanges()` over every content document, so it does not even name the range the save was
about. The window is the request's latency, which is tens of milliseconds against the same
server and on the deployment's VPS the same order as the reader's 10 ms settle read: a selection
made right after tapping the page mark lost the palette about half the time, in either ordering.
A highlight had the same shape — an answer that arrives after the owner started a new selection
would have cleared that one.

**Decision.**

- **The selection is ended by the tap that saves it, never by the answer.** The palette's colour
  buttons call `endSelection()` — the engine's deselect, the palette closed, the registered live
  reader dropped — before the request leaves, exactly as the Note button already did before
  opening the note dialog. The completion keeps only what belongs to the answer: the row, and a
  note's own draft.
- **A bookmark saves with no selection teardown at all.** It marks a page; it has no range to
  end.
- **The palette closes at the tap instead of at the answer.** A save that fails reports its error
  to a menu the owner has already left, which is what a note's failure already did; a save in
  flight no longer leaves a dead menu on screen with its buttons disabled.

**Rejected.**

- **Make `selectPageText` wait for a stable text layer, or retry the read.** The layer was never
  rebuilt in a failing run (`spans=9` at the read) and the range was live at the mouseup, so the
  helper's contract — a DOM range plus the `mouseup` the reader listens for — was not what broke.
  No amount of waiting repairs a selection an unrelated answer deletes.
- **Guard the completion by comparing the saved CFI with the palette's CFI.** The palette's CFI
  goes stale as soon as an outside click dismisses it (that path never re-reads the document),
  and reading the live selection at completion means calling the flush that cancels the pending
  settle read — the read a newer selection is waiting on. A guard that has to guess is worse than
  a teardown that knows when it is.
- **Skip the bookmark's teardown only when a selection is up.** That is the same race with a
  narrower window: the check would run at completion, which is exactly when the owner's newer
  selection exists and is exactly what must not be touched.
- **Fix it in the vendored engine.** Nothing there is wrong: `deselect()` deselects, and the
  palette's lifetime is the app's to own.

**Consequences.**

- **The row pins the answer, not merely the selection.** It holds the `Bookmark page` POST with
  `page.route`, selects the text under it, and then waits for the palette's *buttons* —
  disabled while the save is out — to be re-enabled, which is the one signal that the answer has
  been applied. It then asserts the palette is still over the text. Against the previous code the
  row is red at that assertion on the first attempt (`element(s) not found`: the answer had
  unmounted the menu), where the old assertion — "the palette is visible" right after the
  selection — is green in both orderings and was green in every run that did not hit the window.
- **Measured after the change**: the row 15/15 green in fifteen separate `npm run test:smoke`
  invocations, against 4 of 6 failing before it, and the full suite green twice.
- **What is not pinned: the slower answer.** A selection made *after* a highlight tap, while that
  save is still out, is now untouched by construction (the completion no longer looks at the
  selection at all), but no row drives that ordering: the palette closes at the tap, so a new
  selection cannot be open while the menu's own save is in flight.

## ADR-0089 — A chapter's own fraction is the only page scale two engines share

**Status** Accepted · 2026-12-12 · completes ADR-0084 and ADR-0087

**Context.** Both readers resume by chapter now, and the owner reports that the chapter is right
and the *page* is not:

> Reading «El diario de un hombre decepcionado» on the desktop, I leave it a few pages into chapter
> «1912» — `Chapter 19`, the page that opens on *«—A ti te disgusta el estilo asilvestrado, pero yo
> lo prefiero…»*. I open the same book on the phone and it starts at the top of «1912» — *«Por fin
> empiezo a reconciliarme con el trabajo del Museo…»*. I turn one page there, close it, and the
> desktop reopens at the chapter's start too.

The chapter is not the defect: the page inside it is. `resumeTargetFor` picks the chapter by `href`
(ADR-0087) and then places the page with `nearestPositionToFraction(chapter, saved.fraction)` — the
*whole-book* fraction, which ADR-0084 had already proved is measured differently by the two
engines and therefore names a different chapter. Placing a page *inside* one chapter with it is the
same mistake one level down, and it is not a rounding error. Measured on that book:

- Readium gives a resource `ceil(storedBytes / 1024)` positions
  (`EpubPositionsService.ReflowableStrategy.ArchiveEntryLength`, the `recommended` strategy of
  Readium Kotlin 3.3.0) and `totalProgression = (position - 1) / total`; foliate weighs a section
  by its zip entry's `uncompressedSize` (`view.js`'s `makeZipLoader`, `SectionProgress`).
- The book is 28 spine items: 745 385 bytes uncompressed, 288 318 stored, 296 Readium positions.
- Chapter 18 is `OEBPS/Text/1912.xhtml`: 31 266 uncompressed, 12 522 stored, so 13 positions —
  totalProgression **0.23986 → 0.28041**. On foliate's scale that chapter is **0.19368 → 0.23563**.
  The two ranges do not overlap at all: by chapter 19 the scales have drifted **4.6 points**, more
  than the chapter's whole **4.2-point** share of the book.
- Therefore *every* fraction foliate can report from inside that chapter is below Readium's first
  position for it, and `nearestPositionToFraction(chapter, …)` answers **position 72, the chapter's
  first page**, whatever page the owner was on. The owner's place — 3 412 characters into a
  30 169-character chapter, 11.3% in — reopened at 0%.

Nothing about convergence was wrong: after one page on the phone, its locator row (whose
`progression` is 2%) put the desktop where the phone was, at the chapter's start. Two devices
agreed, on the wrong page.

**Decision.**

- **A position carries where inside its chapter it sits.** `ReadingProgress` and
  `SaveProgressRequest` gain `chapterFraction?: number` — 0–1 through the chapter's *own resource*.
  Migration **18** adds `alter table progress add column chapter_fraction real`; the phone's SQLite
  schema reaches **5** with `chapter_fraction REAL` on `position`, through the file's `hasColumn`
  pattern. The column is written by the winning write, NULL included, exactly as `href` is: a stale
  page inside a chapter the row has left would be believed.
- **Both engines can measure it, because inside one resource there is nothing to weigh.** The phone
  writes `locations.progression` — Readium's `scrollX / contentWidth`, which in a paginated
  resource is `currentItem / pages` (`R2BasicWebView`) — through
  `chapterFractionForLocator`, clamped. The web writes the paginator's own number,
  `(page - 1) / (pages - 2)` for a paginated section and `start / viewSize` for a scrolled one
  (`paginator.js`, `#afterScroll`), read from the renderer's public accessors by
  `chapterFractionOf` in `app/lib/reader/foliate.ts`; it is the value `view.js` has already folded
  into its whole-book fraction by the time the reader hears the event, so it cannot be recovered
  from the event and is asked for directly.
- **Both readers place the page with it, and fall back to the chapter when it is absent.** The
  phone's `positionAtChapterFraction` mirrors the engine's own rule — `ceil(p * (n - 1))` over the
  chapter's positions, which is what `EpubNavigatorFragment.notifyCurrentLocation` reports a
  landing with (ADR-0085) — and the target hands that position *and* the fraction to `goTo`, whose
  `R2EpubPageFragment.loadLocator` scrolls to `setCurrentItem(round(progression * pages))`: the
  page, not the position grid's ~1.6-page step in a long chapter. The web already placed a locator
  row by `locations.progression` (ADR-0086); `locatorResumeTarget` now falls back to the row's
  `chapterFraction` when a locator carries none.
- **Only an EPUB writes one.** A PDF's `section` is already the page (ADR-0077) and its
  fixed-layout renderer offers no page grid, so both clients omit the field and both readers ignore
  it if one arrives: a page is not a fraction of itself.
- **Nothing else moved.** Capture ordering, the forward-only guard, the tombstone rules, the
  arming rules that make an opening not a capture (ADR-0072, ADR-0085) and the offline queue's
  semantics are untouched; the queue stores the whole request as JSON, so it carried the field
  without a change, and the phone's `position` row keeps it so a library row this device adopts
  does not lose its page.

**Rejected.**

- **Read the page out of the CFI's character offsets on the phone.** The offsets are steps through
  *foliate's* parsed document — a browser's DOM — and Readium builds its own tree from the same
  XHTML; the two need not agree on a step boundary, a text node or a character index. A resume
  would also have to open and walk a document to place one page, and become a resume that can fail
  on a book that otherwise opens.
- **Send an excerpt with every position and search for it.** That is the right shape where there is
  no place at all — a CFI highlight on the phone (gap 6) — and the wrong one here: it puts a text
  walk on every page turn, on both clients, for a place the engines can already measure.
- **Invert the whole-book fraction through the chapter's share of the book.** That assumes the two
  engines weigh the book identically, which is precisely the premise that fails — 745 385 against
  288 318 bytes in this book, and the ratio is not constant per file.
- **Have the web write a Readium-shaped position, or the phone a CFI.** One dialect per row is the
  contract that keeps either client's own resume exact (ADR-0066); a second string per row is a
  second thing to keep in step.
- **Widen the landing tolerance so the chapter's first page counts as close.** The tolerance around
  a resume target exists to tell a landing from a move (ADR-0085), not to excuse a page nobody
  asked for.
- **Normalise on the server.** A route that opened the book to translate one engine's measure into
  the other's would undo ADR-0021 and ADR-0087's separation.

**Consequences.**

- **The report is a test.** `mobile/test/reader.cross-engine.test.ts` replays the book's measured
  spine, asserts the scale drift first (foliate's whole range for «1912» lies below Readium's whole
  range, and the drift is wider than the chapter) and then the resume: the same row opens at
  position 74 (the page the owner left, `ceil(0.1131 * 12)` into the chapter) where the previous
  `resumeTargetFor` answered 72, the chapter's start. Only the numbers are in the repository, never
  the book.
- **The wire is pinned by four** in `server/reader.progress.test.ts` — a fraction round-trips
  through `GET`, a refused older capture keeps the stored one, a winning write that omits it clears
  it, and `0` is stored as a fraction rather than dropped as an absence — plus the range check
  (outside 0–1 is a `400`, both ends are legal).
- **The phone's rules are pinned by four** in `mobile/test/reader.test.ts`: the chapter's own
  fraction chooses the page and the whole-book one does not interfere, a fraction outside 0–1 is
  clamped, a fraction that is not a number is treated as absent (the legacy fallback, unchanged),
  and a PDF keeps its page whatever the row carries.
- **The web's write is pinned by a row** in `e2e/app.spec.ts`: on the third chapter of the
  generated book, every `PUT` carries a `chapterFraction` inside 0–1, and the turned page's is a
  place in the chapter (below the two thirds where the chapter starts) rather than a copy of the
  whole-book number.
- **What is not fixed: a row without the field still lands at the chapter's edge.** Every row
  written before migration 18, and every write from a client that has not been updated, resumes by
  ADR-0084's rule; it gains the field the next time that owner moves in that book.
- **What is not fixed: the fraction is page-granular.** The two engines paginate a chapter
  differently — a font size, a margin, a viewport — so a resume can land a page away from the page
  the other device showed; it is a page of the same text, not the chapter's start. Making it exact
  would need an anchor in the text, which is gap 6's problem, not this one.
- **What is not fixed: gap 8.** A *range* CFI still restores at the start of its range on the web
  (`ARCHITECTURE.md`), a page before where the readout said; nothing here touches the same-engine
  offset.
