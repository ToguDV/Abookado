# Daily maintenance audit — 2026-12-14

A scheduled audit of the tree at `1d9cbd7` (v0.10.0): data persistence, documentation and
architecture. It looked only for defects a green tree can hide — a promise a document makes that
the code does not keep, work that can be lost or corrupted, a guard that does not guard what it
says it guards. Style preferences are out of scope; so is anything no gate could express as a
test.

**Result.** 34 findings raised: 7 refuted by their own skeptics without a fix, 27 adopted. Those 27
became 23 changes — three auditors filed the same README rotation command and two filed the same
retired-worker comments, and the two CI-filter findings are one edit. Each change carries a
regression test that was red before it and green after. A defect nobody filed was surfaced while
fixing the restore recipe and is fixed with the same test.

A finding was only filed with a command whose output showed it. A fix was only filed with a test
that failed on the code before it. Both directions are below.

## Method

Nine auditors, each over one area and read-only, returning at most five findings with a command
and its real output. Every finding then went to two skeptics with different jobs: one re-ran the
evidence from scratch instead of reading the auditor's transcript, the other looked for the
sentence in this repository that makes the behaviour wrong, asked whether the proposed test could
be red today and green after the minimal fix, and checked the fix against the ADRs it touches. A
finding needed both skeptics to let it stand; a skeptic's default was refutation.

The fixes were then partitioned by file ownership across eight agents in one worktree (the two
draughtsman-level component fixes in a second pass, so the Playwright fixture was never shared),
so no two agents wrote the same file. Each agent reproduced its finding first, wrote the failing
test, made the minimal fix, and re-ran green; what follows quotes those runs.

## Persistence

### A catalogue cleanup unlinked bytes a concurrent request had just committed

`discardFiles()` in `server/catalogue/routes.ts` unlinked the candidate paths a DELETE or a
refused/replaced cover write left behind, without staging them and without reading the table
again. A book's path is content-addressed by its own hash, so a re-import of the same bytes names
that path; two uploads of one image name one digest path. The pending unlink then deleted the
winning row's file:

```bash
# after DELETE /api/books/1 answered 204 while a same-hash re-import committed
delete status 204
row after delete [{"id":2,"path":"books/33/33d97f…epub"}]
file exists for row 2 false
# two concurrent cover PUTs of one image: the stale one cleaned up the winner's file
A status 409 {"error":"cover_conflict"}
B status 200
row cover file exists false
```

Because uploads dedupe by hash, re-posting the file answers `duplicate` and never rewrites the
bytes, so the book could not be repaired by hand. ADR-0075 and ADR-0080 both say a request deletes
only a path no row names.

`discardFiles` now applies the two-phase rule `reclaimOrphans` already implements: rename each
candidate into `tmp/`, read `referencedPaths(db)` (exported from `server/catalogue/orphans.ts`),
rename back any path a row now names, unlink only the rest. Regression tests:
`server/books.test.ts` *"deleting a book never unlinks bytes a re-import committed"* and
`server/cover.test.ts` *"a stale cover write never unlinks the picture a concurrent upload
commits"* (both red today with `actual: false, expected: true`).

### The restore recipe extracted the database and left the files to chance

`docs/DEPLOYMENT.md` restored `backup.db` alone. After the snapshot a deleted book's bytes are
unlinked from the volume, and a replaced cover moved to a new digest path while the old one was
removed, so the restored rows named files the volume no longer carried. The recipe now extracts
`backup.db books covers` together and says why: files added since the snapshot are left as
orphans for `npm run gc -- --delete`.

The same pass found the second archive recipe writing `library.db` into the tar while the restore
extracts `backup.db`, so a restore from a stopped-container archive could not work at all. That
archive now stages its frozen copy as `backup.db` inside the same `sh -c`, and both recipes name
the member the restore extracts. Regression tests: `server/restore-recipe.test.ts` *"a restored
snapshot finds the book and cover bytes its rows name after files changed"* and *"both documented
archives carry the member the restore extracts"*.

### A CFI write over a legacy row left `dialect` at `locator`

`saveProgress` and `createAnnotation` in `server/reader/repository.ts` updated every column of the
conflict target except `dialect`, so a progress row or a revived annotation that Phone-era code had
written as `locator` kept that value under a foliate CFI — the column ARCHITECTURE declares legacy
with `'cfi'` as its only written value (ADR-0095). Both `ON CONFLICT DO UPDATE` clauses now set
`dialect = 'cfi'`. Regression test: `server/reader.test.ts` *"a CFI write clears a legacy locator
dialect on progress and on a revived annotation"* (red today with `'locator'`).

### A search query carrying a NUL answered 500

FTS5 treats an embedded `\u0000` as the end of its query string and throws; `GET /api/books?q=a%00b`
came back `500 server_error` instead of a refusal. The catalogue route now rejects it with the
existing `400 invalid_request` before either the trigram or the short-needle path can see it.
Regression test: `server/pages.test.ts` *"a search carrying a NUL byte is refused instead of
answering 500"* (red today with `500 !== 400`).

### A weak `If-Range` validator bought a partial response

`ifRangeMatches` stripped the `W/` prefix before comparing, so a weak validator matched the strong
ETag and a `Range` request was answered `206` with a slice, against RFC 9110's rule that only a
strong validator may satisfy `If-Range`. It now compares the header verbatim with the ETag: weak
tags and dates both force the whole file with `200`. Regression test: `server/books.test.ts` *"a
weak If-Range validator gets the whole file"* (today `status 206` and `content-range: bytes
0-9/1147`).

## Documentation

### The README rotation command never passed `--reset`

`README.md` documented `npm run auth:create --reset`. npm consumes everything after the script
name; without the `--` separator the flag never reaches the script, so rotation silently became a
plain create and answered `409`-style refusal instead of replacing the credential. All three
auditors who read the README filed it. Corrected to `npm run auth:create -- --reset`, matching the
script's own usage line. Regression test: `server/create-user.test.ts` *"the rotation command README
documents passes --reset through npm"* — it parses the code span out of `README.md`, seeds a
temporary library through the CLI, runs the documented command through npm, and asserts exit 0 and
that the new password verifies.

### Six source comments still sold the service worker ADR-0064 retired

`shared/books.ts`, `server/db.ts`, `app/lib/pdfCover.ts`, `server/catalogue/backfill.ts`,
`electron/config.ts` and `desktop/ConnectScreen.tsx` explained cover cache-busting and the origin
root through a worker that no longer exists. All six now give the current reason (the browser's
HTTP cache under a versioned URL; the built bundle's absolute `/` paths). Because the guard's own
rule matched two literal phrases and walked its trees twice too narrowly, `scripts/check-docs.mjs`
rule 7i now matches `service worker`, `worker's cache`, `worker claims` and `no worker registers`
(skipping lines that say retired/superseded/ADR-0064/ADR-0095), `SOURCE_ROOTS` includes `desktop`
for the ADR-citation rule, and `scripts/check-tokens.mjs` walks `.html` anywhere it walks `.tsx`.
Regression tests: `server/docs.test.ts` *"no source comment presents the retired service worker as
a live cache"* and `server/check-docs.test.ts` *"a bad ADR citation in desktop fails the docs
guard"*, *"a stale worker cache comment in server fails the docs guard"*.

### The docs CI job skipped every non-Markdown input its guard reads

The `docs` filter in `.github/workflows/ci.yml` matched `*.md`, `package.json`,
`src/catalog/sections.ts` and `scripts/check-docs.mjs` — not the source tree the guard walks, not
the workflows it parses, not `scripts/check-links.mjs`. A PR editing one of those sources could
have broken a docs rule and skipped the job that checks it entirely. The filter now covers them
and the comment and README's CI table say so; the `code` filter gained `desktop/` (the token guard
scans it), and the `desktop` filter gained `e2e/`, `scripts/`, `vite.config.ts` and
`shared/serverAddress.ts` (its own suite and build inputs). Regression tests:
`server/ci-filters.test.ts` *"the docs job runs for every non-Markdown input the docs guard reads"*
and *"the code filter matches the desktop shell it guards the tokens of; the desktop filter matches
the suites, scripts and configs its job runs"* — each extracts the real regex out of the workflow
and matches paths against it.

## Architecture

### The credential CLI accepted what the login route refuses

`server/scripts/create-user.ts` stored any username length and any password length; the login
route's schema rejects a username over 64 characters or a password over 256 with `400`, so a
credential created that way could never sign in and the owner was locked out. The CLI now refuses
both before `upsertOwner` with the same bounds. Regression test: `server/create-user.test.ts`
*"rejects a username or password longer than the login route accepts"*.

### An oversized EPUB cover cost the book its metadata

`readCover` in `server/import/epub.ts` let the 3 MB `LIMITS.cover` throw out of the whole metadata
read, so an EPUB with a large cover image imported with no title, no authors, no subjects and no
language. The cover read is now isolated: an oversized or unreadable entry yields no cover and the
OPF's metadata survives. Regression test: `server/import-epub.test.ts` *"an oversized cover never
discards the EPUB's title and authors"*.

### The in-container proxy recipe named a hostname the stack does not have

`docs/DEPLOYMENT.md` told an owner to forward to `library`; the compose service is `api`, and
`library` is only the project and network name, so the proxy could not resolve it. The recipe and
the two compose comments now say `api:8787`. Regression test: `server/deployment.test.ts` *"the
in-container proxy recipe names the compose service"* (parses the service keys from
`docker-compose.yml` and the documented hostname).

### Opening a book queued a write

`app/screens/ReaderScreen.tsx` armed progress the moment `init()` resolved, while the engine keeps
emitting settle relocates for the page it opened on. A plain open was a capture with a fresh
timestamp, which is what overwrites another device's newer position (ADR-0072). The reader now
remembers the identity it landed on and ignores relocates naming that same page, arming on the
first relocate that actually moves; the gate is one-time, so turning back to the opening page later
still writes. Regression test: `e2e/app.spec.ts` *"opening a book does not write a position"* — the
suite intercepts every `PUT …/progress` and asserts zero after 1.5 s of an untouched open (today:
one PUT).

### A failed shelf load hid behind the previous shelf

`useLibrary` kept the previous `books`/`rail`/`cursor` on error, and `LibraryScreen` renders its
alert only while `books` is null, so a 503 after the first page showed the old shelf under the new
filter label with no error at all. The catch now clears the shelf before setting the error, and
`LibraryScreen`'s existing branch shows the alert and *Try again*. Regression test:
`e2e/app.spec.ts` *"a failed shelf load is an error, not the previous shelf"*.

### The client's shelf predicate matched across field boundaries

`matchesQuery` joined title, authors and tags into one folded string, so `alpha beta` matched a
book titled *Alpha* by *Beta* that the server (whose `book_search` keeps columns apart with
newlines) excludes — a freshly imported book could be added to the shelf and leave `total` one
below what is shown. The predicate now folds per column, mirroring `book_search` exactly.
Regression test: `server/shelf-query.test.ts` *"the client shelf predicate agrees with the server
query"*.

### A saved CFI that resolved to index −1 was resumed anyway

`resolveNavigation` returns index −1 for a spine item the book does not have; `ReaderScreen`
trusted any truthy result, so a position from another book meant the reader opened "ready" with no
content laid out. The saved CFI is now resumed only when `resolved.index >= 0`, otherwise the book
opens at the text start. Regression test: `e2e/app.spec.ts` *"a saved CFI that does not resolve
opens at the text start"*.

### `parseOrigin` took port 0 and misread six-digit ports

`new URL('http://host:0')` parses with port `0` and `parseOrigin` accepted it; the written-port
recovery regex stopped at five digits, so `host:999999` was refused as an unreadable address
instead of with the port sentence (ADR-0069). Port 0 is now refused with `kind: 'port'` and both
written-port guards match any digit run. Regression test: `electron/config.test.ts`
*"a_port_the_field_cannot_mean_gets_the_port_sentence"* extended with `http://…:0`, `https://…:0`
and `library.example:999999`.

### The navigation guard did not run for subframes

`guard()` in `electron/windows.ts` listened to `will-navigate`, which fires only for the main
frame, so an iframe inside the library window could load another origin with no policy in the way
(ADR-0050). It now listens to `will-frame-navigate`, which covers the main frame and every
subframe with the same permit/prevent/hand-off rule. Regression test: `e2e/desktop-frame.ts` — two
loopback servers, an iframe pointing at the second, the bundled app, and an assertion that the
second origin was never reached; it runs through `npm run desktop:smoke`, which now drives both
shell suites, so the CI `desktop` job guards it too.

### The setup screen promised port 8787 for http

The Port field's hint said `http gets 8787`; the desktop shell keeps 80 for `http://` and
completes a bare host to `https://` (ADR-0070). The hint and its comment now say so. Regression
test: `e2e/desktop.ts`'s dead-origin phase reads the rendered hint and asserts it names 80/443 and
not 8787.

### `desktop:dev` hardcoded the Linux Electron binary

`scripts/desktop-dev.mjs` resolved `node_modules/electron/dist/electron`, which is the Linux
layout; the package publishes `path.txt` naming the platform binary (`electron.exe` on Windows,
the app bundle's binary on macOS) and `e2e/desktop.ts` already reads it. The dev loop resolves the
binary the same way. Regression test: `electron/packaging.test.ts` *"the dev loop resolves the
Electron binary through path.txt"*.

### The token guard missed camelCase inline hex

The rewritten inline-colour rule matched `background-color:` and `backgroundColor:` only when the
property was lowercase and unquoted; `style={{ backgroundColor: '#fff' }}` passed (ADR-0001). The
rule is now case-insensitive and accepts an optional quote before the delimiter, so the JSX
spellings and quoted CSS keys are caught like the kebab ones. Regression test:
`server/token-guard.test.ts` *"a camelCase inline style hex in a .tsx fails the guard"*.

### Both guards documented `desktop/` and skipped parts of it

`scripts/check-tokens.mjs` walked only `.ts`/`.tsx`/`.css`, so a `desktop/**/*.html` passed the
token rules; `scripts/check-docs.mjs` walked its `SOURCE_ROOTS` for ADR citations and
`desktop/` was not one of them, so a citation in the shell's screen could point at any ADR.
Both trees are now walked (`.html` in the token guard; `desktop` added to `SOURCE_ROOTS` guarded by
`server/check-docs.test.ts`). Regression tests: `server/token-guard.test.ts` *"an html file under
desktop is scanned like the top-level entries"* and `server/check-docs.test.ts` *"a bad ADR
citation in desktop fails the docs guard"*.

### `DropdownMenu` rendered inline instead of in a portal

The component sits in the sheet's Overlays section, draws with `z-popover`, and rendered its list
with `absolute` inside its own stage — clipped by the specimen card's `overflow-hidden` and with no
focus trap, against AGENTS.md's overlay invariant ("every overlay renders in a portal … and uses
`useFocusTrap`"). It now renders the open list through `createPortal(…, document.body)` with fixed
coordinates measured from the trigger (flipping above when there is no room, clamped to the
viewport, re-measured on resize/scroll), keeps outside-click detection across trigger and menu, and
uses the shared `useFocusTrap` for Escape, Tab containment and focus restore. No prop changed.
Regression tests: `e2e/sheet.spec.ts` *"the dropdown menu portals into the body and keeps the
keyboard inside"* (red today: "the menu is not a direct child of document.body") and
`server/overlay-contract.test.ts` *"DropdownMenu portals its menu and traps focus"*.

### `AnnotationCard` still promised an offline queue

`README.md`'s row and the component's doc comment described a `pending` state as "one made on this
device and not yet in the library", with a *Not synced* badge and "deleting only drops the queue
entry" — a state ADR-0064/ADR-0095 deleted with the PWA. The `pending` field, the badge branch, the
Edit guard and the specimen that showed it are gone; the README row lists `annotation`, `onJump`,
`onEdit`, `onDelete`. Regression test: `server/overlay-contract.test.ts` *"the component table does
not promise the retired offline queue"* (red today on the README row's "queue entry").

## Refuted

Seven findings were refuted after reproduction; three of the seven reproduced but failed the rule
or the test ground, and four failed both skeptics. The reasons matter as much as the fixes:

| Finding | Why it was not a defect |
| --- | --- |
| gc's staged restore overwrites bytes an import just wrote at the candidate's path | ADR-0075 prescribes exactly the two-phase pass `reclaimOrphans` implements (rename to `tmp/`, re-read the table, rename back what a row names); the proposed change is a redesign of the rule the ADR states, not a correction of code that broke it |
| the live backup snapshot can name files a concurrent DELETE removed | no sentence promises a point-in-time-consistent file set across a live snapshot; the recipe justifies itself by per-file immutability (`books/` content-addressed, covers renamed), and the window is the one ADR-0074 already records |
| re-uploading the same file returns `duplicate` without repairing a missing book file | ADR-0075's own "What is not fixed" bullet names a file deleted behind the server's back; the finding quoted the Consequences sentence and not the five lines that limit it |
| a clamped annotation create can resurrect its tombstone once the 24 h skew catches up | the probe reproduces, but the fix needs a new column and a migration, and ADR-0082 — the ADR the finding cites — decides "no migration and no wire change" |
| `docs/API.md` omits the `deletedAt` parameter `DELETE` annotations uses | docs/API.md declares itself the list of routes, headers, status codes and rules; the parameter is documented where it is minted and where it is read, and no document promised the route table enumerates every query key |
| ADR-0045 and ADR-0053 still mention the retired worker and a deleted network-off test | accepted ADR text is append-only and records what was decided then; docs/DECISIONS.md prescribes how an amendment is noted, not that every historical mention must carry one |
| cover tones in `src/lib/books.ts` hardcode two non-palette hex values | ADR-0003 scopes `palette.json` to the five brand colours; the two tones are generated cover art, and ADR-0004 forbids external images, not non-palette cover colours |

## Gates

| Gate | Before | After |
| --- | --- | --- |
| `npm run check:docs` | 2371 checks | 2423 checks |
| `npm run check:tokens` | pass, camelCase and `desktop/*.html` holes | pass, holes closed |
| `npm run check:links` | 124 links | 124 links |
| `npm test` | 180 pass | 205 pass |
| `npm run test:smoke` | 37 pass | 41 pass |
| `npm run desktop:check` | 61 pass | 62 pass |
| `npm run desktop:smoke` | the window suite | the window suite and the subframe suite |
| `npm run build` | pass | pass |

`npm run desktop:smoke` was run end to end on this machine: both suites printed `desktop: ok` and
`frame: ok`.

## What this did not close

- `discardFiles`' two-phase cleanup closes the window it reproduced (a row committed while the
  cleanup was pending). A real upload that writes bytes *before* its row commits and inserts after
  the second table read is the upload-before-insert window ADR-0075 already documents; `gc`'s age
  guard is what covers it there, and the route-side cleanup has no age guard.
- The book file route answers a missing file the same way whether the row is stale or the disk
  lost it; the audit did not find a gate that could tell those apart, and unchanged.
- The audit did not re-open the two known gaps yesterday's sweep recorded (a crash between `tmp/`
  and its rename still leaves a file no pass collects; the throttle key assumes one appending
  proxy).

## Reproducing

Each fix is guarded by a check that fails when it is undone, so none of this needs to be
remembered by hand:

```bash
node scripts/check-docs.mjs      # the retired-worker comments, the desktop citations, the docs filter's inputs
node scripts/check-tokens.mjs    # camelCase inline hex, desktop html
npm test                         # the 25 server tests this sweep added
npx playwright test              # opening writes nothing, the failed shelf load, the unresolved CFI, the portalled menu
npm run desktop:check            # ports 0 and six digits, the dev loop's path.txt
npm run desktop:smoke            # the subframe guard and the setup screen's hint
```

A guard rule is a canary, not a proof: it greps the sentence it knows how to read, so a paraphrase
escapes it. That is the trade the file already makes — the failure it catches is the one that
happens, a document left behind when the code moved.
