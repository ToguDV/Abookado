# Daily maintenance audit — 2026-12-20

A scheduled audit of the tree at `71d7f4f` (v0.10.0): data persistence, documentation and
architecture. It looked only for defects a green tree can hide — a promise a document makes that
the code does not keep, work that can be lost or corrupted, a guard that does not guard what it
says it guards. Style preferences are out of scope; so is anything no gate could express as a
test.

**Result.** 34 findings raised: 4 refuted by their own skeptics without a fix, 30 adopted. Those 30
became 27 changes — three pairs were the same defect filed by two auditors (the deployment restore
command, the Popover focus trap, the AGENTS `covers:cap` flags), each merged into one edit. Every
change carries a regression test that was red before it and green after. A defect nobody filed
was not added in the fixing pass.

A finding was only filed with a command whose output showed it. A fix was only filed with a test
that failed on the code before it. Both directions are below.

## Method

Eleven auditors, each over one area and read-only, returning at most four findings with a command
and its real output. Every finding then went to two skeptics with different jobs: one re-ran the
evidence from scratch instead of reading the auditor's transcript, the other looked for the
sentence in this repository that makes the behaviour wrong (or right), asked whether the proposed
test could be red today and green after a minimal fix, and checked the fix against the ADRs it
touches. A finding needed both skeptics to let it stand; a skeptic's default was refutation.

The fixes were then partitioned by file ownership across ten agents in one worktree, with a second
pass for the two groups that shared `README.md`, `server/ci-filters.test.ts` and
`e2e/app.spec.ts` so no two agents ever wrote one file. Each agent reproduced its finding first,
wrote the failing test, made the minimal fix, and re-ran green; what follows quotes those runs.

## Persistence

### `covers:cap` unlinked a displaced custom cover the row named again

`capStoredCovers` in `server/catalogue/backfill.ts` computed the old cover paths from the stale row
read at the start of the pass and handed them to `removeFiles()` with no staging and no re-read of
the table. The pass is documented as safe on a live server (ADR-0075): an owner cover upload that
commits between the repoint `UPDATE` and the unlink can point the row back at the old path, which
the pass then deletes. The row names a file that no longer exists:

```bash
# custom cover replaced by the cap pass; owner re-uploads the same image mid-pass
injected owner commit: true
report: { capped: 1, skipped: 0, leftovers: [] }
row: { custom_cover_path: 'covers/aa…-33c31fb236ffd112.png', cover_version: 2 }
row names a file that exists: false
```

Both branches of the cleanup now use an ADR-0075 two-phase `discardFiles` local to the pass: rename
each candidate into `tmp/`, read `referencedPaths(db)` fresh, rename back any path a row names,
unlink only the rest, and report non-`ENOENT` failures as leftovers. Regression test:
`server/backfill.test.ts` *"a cover commit landing after the cap pass repoint is not unlinked by its
cleanup"* (red today with the row's path missing from disk).

### `PUT progress` coerced a JSON `null` to zero and the epoch

The progress schema in `server/reader/routes.ts` lacked the explicit `null` union the annotation
schemas carry, so Ajv's coercion turned an explicit `null` into `0`: a `chapterFraction: null`
became the chapter's first page instead of NULL, an `updatedAt: null` became capture `0` and was
refused against any existing row, and `fraction`/`section: null` was accepted as `0` instead of
`400`. `shared/reader.ts` and `repository.ts` both say NULL means "this writer measured none, not
zero" (ADR-0089):

```bash
updatedAt:null 200 {"progress":{…,"capturedAt":1000},"applied":false}
chapterFraction:null 200 {"progress":{…,"chapterFraction":0},"applied":true}
fraction:null,section:null 200 {"progress":{…,"fraction":0,"section":0},"applied":true}
```

`progressBody` now admits `null` on all four numeric fields; the handler rejects a null
`fraction`/`section` with `400 invalid_request` and maps only numeric `chapterFraction`/`updatedAt`
(mirroring the annotation handlers). Regression test: `server/reader.progress.test.ts` *"a null
progress field is not coerced to zero or the epoch"* (red today with `applied: false`,
`chapterFraction: 0`, and `200`).

### `GET /api/books` accepted an empty cursor as the first page

The list route tested the cursor for truthiness in both the decode and the rejection guard, so
`?cursor=` — a cursor the server never minted — silently answered page one with `200` instead of
being refused like any other undecodable cursor (ADR-0039):

```bash
cursor= 200 {"books":[],"nextCursor":null,"total":0,"totalBytes":0,"genres":[]}
cursor=not-a-cursor 400 {"error":"invalid_request"}
```

The `cursor` query property now carries `minLength: 1`, so the existing validation handler answers
`400 invalid_request`. Regression test: `server/pages.test.ts` *"an empty cursor is refused instead
of answering the first page"* (red today with `200 !== 400`).

### The search index kept a stored genre outside the closed set

Migration 11's `book_search` triggers indexed every `tag` linked by `book_tag`, including a
`kind='genre'` row outside the closed set, while `tagsByBook` and the facet query drop that same
tag from the wire (ADR-0038). An older library could be found by a genre its summary hides, and
the client predicate disagreed with the server — the exact drift `shelf-query.test.ts` exists to
catch:

```bash
server q=western finds: [ { id: 1, title: 'Unclassified', genres: [] } ] total 1
client matchesQuery: false
```

`openDatabase` now registers a deterministic `is_genre` SQL function next to `fold`, and an
append-only migration 20 recreates the three tag triggers with `and (t.kind = 'subject' or
is_genre(t.name))` and recomputes `book_search` once for an existing library. Regression tests:
`server/shelf-query.test.ts` *"the client shelf predicate agrees with the server query"* extended
with a legacy genre tag, and `server/db.test.ts` *"a version-19 library loses a stale genre from
the search index"*.

### The cover route answered 200 to weak, list and wildcard `If-None-Match`

`GET /api/books/:id/cover` compared `if-none-match` with strict string equality while the book
file route already used `etagMatches()` for HTTP's weak, list and `*` forms. Standard
revalidations therefore re-downloaded the whole jacket:

```bash
"W/\"aaaa…-cover-0\"" -> 200 bytes 70
"\"nope\", \"aaaa…-cover-0\"" -> 200 bytes 70
"*" -> 200 bytes 70
```

The route now calls `etagMatches(header(...), etag)` from `file-response.ts`. Regression test:
`server/books.test.ts` *"imports an EPUB: metadata, subjects, cover and the file itself"* extended
with weak, list and wildcard validators (red today `200 !== 304`) and the stale-tag `200` case
kept.

## Documentation

### The README said annotation pages arrive in 200 while the client asks for 500

`README.md` said the annotations list arrives in pages of 200; the route's default is 200, but the
app's only caller sends `?limit=500` (`ANNOTATION_PAGE_LIMIT`), and ADR-0047 has the client ask for
the ceiling. The README now states the client asks for the 500-row ceiling and walks those pages.
Regression test: `server/docs.test.ts` *"the README annotation page size matches the limit the
client asks for"* (red today `200 !== 500`).

### The README claimed every gate is an AGENTS.md command; the link check was not

`README.md` says every gate but `docker` is a command in AGENTS.md, but the `docs` CI job runs
`node scripts/check-links.mjs` before `check-docs.mjs`, and AGENTS.md named neither that script
nor an npm alias:

```bash
ci.yml docs job run steps: ["node scripts/check-links.mjs","node scripts/check-docs.mjs"]
AGENTS.md mentions check-links.mjs: false
package.json scripts invoking check-links: []
```

AGENTS.md § Commands now documents `node scripts/check-links.mjs` as the docs job's first step.
Regression test: `server/docs.test.ts` *"every step of the CI docs job is a command AGENTS.md
documents"* (red today on the link step).

### AGENTS.md advertised the `covers:cap` flags without npm's `--`

`covers:cap` was documented as `(--dry-run / --force)`; npm consumes both itself, so the script
ran with no arguments — a requested dry run became a live pass that rewrote covers and rows:

```bash
--- documented command: npm run covers:cap --dry-run
capped 1 covers (0 already small enough, unreadable or missing) — 7 kB on disk now
cover_path: 'covers/aa….png' -> 'covers/aa….jpg', cover_version: 0 -> 1
```

AGENTS.md now says `(-- --dry-run / -- --force)`, matching the script's own usage line and
ADR-0052. Regression test: `server/docs.test.ts` *"AGENTS.md documents the covers:cap flags with
npm's `--` separator"* (red today on the bare flags).

### The restore recipe's orphan cleanup could not run in the api image

`docs/DEPLOYMENT.md` told the owner to reclaim restored orphans with `npm run gc -- --delete`. In
the runtime image that script resolves to `tsx server/scripts/gc.ts`; the Dockerfile deletes
`node_modules/tsx` and copies only the bundled `server/scripts/gc.js`, and run from the host
checkout it reads the checkout's `./data`, not the volume:

```bash
> abookado@0.10.0 gc
> tsx server/scripts/gc.ts --delete
sh: 1: tsx: not found
exit code: 127
```

Both references in § Restore now name the bundled in-image command, `docker compose exec api node
server/scripts/gc.js --delete`. Regression test: `server/deployment.test.ts` *"the documented
orphan reclaim command runs in the api image"* (red today on `npm run gc`).

### The `?w=` cover promise omitted the never-enlarged exception

`docs/API.md` promised `?w=<128|192|320|448>` "answers the jacket rendered at that width". A jacket
narrower than the rung is returned byte for byte with its own type (ADR-0053), and the wire
contract did not say so:

```bash
upload 201 cover?w=448 200 image/png width=120 height=180
```

Both the route row and the covers paragraph now state the exception (and that an undecodable
jacket is served as stored). `scripts/check-docs.mjs` rule 7 gains `[api-cover-enlarged]` — a
guard that fails if that wording is dropped — with the fixture mutation test
`server/check-docs.test.ts` *"a cover paragraph that promises only the rendered width fails the
docs guard"* (red today: the check returned exit 0).

### The API docs gave the wrong condition for `409 deleted`

`docs/API.md` described `409 {"error":"deleted"}` as "when the id is a tombstone newer than this
create". The route refuses whenever the create cannot prove it is strictly newer — captured at or
before the tombstone, with no capture time, or with a capture the 24 h clamp touched
(ADR-0040, ADR-0082):

```bash
delete 204 POST createdAt= tombstone 409 {"error":"deleted"} POST createdAt= tombstone+1 201
```

The route row and the example comment now state the real rule and cite both ADRs. Rule 7k
(`[api-annotation-tombstone]`) guards the sentence, with `server/check-docs.test.ts` *"a tombstone
rule that only says newer than this create fails the docs guard"* (red today).

### A stale "JSON only" CSRF claim survived in `server/app.ts`

An orphaned comment above the `onSend` hook asserted every mutating route is JSON only and
therefore safe from a cross-site form. ADR-0092 exists because that argument is false for the two
multipart routes (`POST /api/books`, `PUT /api/books/:id/cover`):

```bash
server/app.ts:81:  /* JSON only: no browser form can post it cross-site without a preflight. */
server/catalogue/routes.ts:254:    if (!request.isMultipart()) {
server/catalogue/routes.ts:419:      if (!request.isMultipart()) return reply.code(400)…
```

The line is gone. Regression test: `server/auth.test.ts` *"no server comment repeats the JSON-only
CSRF claim ADR-0092 retired"* (red today on the comment).

### The ADR guard and docs filter skipped `public/` and `.html`

The docs guard's rule 2 promises every `ADR-####` in the docs or source tree resolves, but
`SOURCE_ROOTS` omitted `public/` and `SOURCE_EXTENSIONS` omitted `.html` (and the reference walk
never read non-docs Markdown). The vendored engine is exactly where citations live —
`public/vendor/foliate-js/*.js` carries eleven patch citations — yet a bogus one passed, as did a
bad citation in `desktop/index.html`; the docs CI filter also lacked `public/`:

```bash
--- check-docs on a copy with a bogus ADR citation planted in public/vendor and desktop/index.html ---
docs ok: 2438 checks
exit=0
```

`SOURCE_ROOTS` now includes `public`, `SOURCE_EXTENSIONS` includes `.html`, rule 2 walks Markdown
under `public/` (`VENDORED.md`), the docs filter matches `public/`, and README's docs row says so.
Regression tests: `server/check-docs.test.ts` *"bad ADR citations under public/ and in HTML files
fail the docs guard"* (red today: exit 0) and `server/ci-filters.test.ts` extended with
`public/vendor/foliate-js/paginator.js`.

## Architecture

### The first unknown-username login ran two scrypt calls

`verifyDecoy()` built its decoy hash lazily on first use, so the first probe of an unknown username
ran `hashPassword` plus `verifyPassword` — two scrypt calls to the owner's one, leaking username
existence by timing, against the promise in both `password.ts` and `service.ts`:

```bash
existing wrong password: 1
first unknown username: 2
second unknown username: 1
```

The decoy is now computed once at module load, so every failed lookup costs one scrypt call.
Regression test: `server/auth.test.ts` *"a failed lookup costs one scrypt call, even on the first
unknown username"* (red today `firstUnknownUsername: 2`).

### A malformed `container.xml` discarded the EPUB's OPF metadata

`findOpfPath()` read and parsed `META-INF/container.xml` with no isolation, so a corrupt or
oversized entry threw out of `readEpubMetadata()`; `extractMetadata` swallowed that into empty
metadata and the documented fallback to the first `.opf` never ran (`server/import/epub.ts:23-24`).
A valid OPF lost its title, authors, subjects, language and cover:

```bash
readEpubMetadata threw: invalid distance too far back
extractMetadata: {"title":null,"authors":[],"language":null}
```

The container read is now isolated (`null` on throw) so the `.opf` scan runs, exactly as
`readCover()` already does. Regression test: `server/import-epub.test.ts` *"an unreadable
container.xml still yields the OPF metadata"* (red today with nulls).

### UTF-16 OPF metadata was ignored on import

`readEpubMetadata` and `findOpfPath` decoded XML with `toString('utf8')` unconditionally, so a
UTF-16 OPF (valid XML/EPUB) became NUL-interleaved garbage and the book fell back to its filename
with `needsReview`:

```bash
{"title":null,"authors":[],"subjects":[],"language":null}
```

A `decodeXml()` helper now honours the UTF-16LE/BE and UTF-8 BOMs (and sniffs BOM-less UTF-16
`<?`), falling back to UTF-8, for both the container and the OPF. Regression test:
`server/import-epub.test.ts` *"a UTF-16 OPF still yields the metadata"* (red today).

### Cover renditions skipped the documented unsharp mask

`renderCover()` in `server/import/cover.ts` promised "the same Lanczos, the same unsharp mask" as
the encoder (ADR-0052, ADR-0053) but omitted `.sharpen(SHARPEN)`, so every `?w=` rendition was a
softer, unsharpened resize:

```bash
renderCover === no-sharpen pipeline: true
renderCover === unsharp pipeline: false
bytes: 6941 6941 7269
```

`.sharpen(SHARPEN)` now sits between `flatten` and `jpeg`, matching `fitCover`. Regression test:
`server/cover.test.ts` *"a rendition carries the unsharp mask the encoder promises"* (red today
equal to the unsharp-free pipeline). The `e2e/covers.spec.ts` fidelity assertions still pass.

### A bare IP with an out-of-range port got the unparsable-address sentence

`parseOrigin` checked the written port only when `new URL()` could parse the scheme-less form; a
scheme-less IPv4/IPv6 literal with a port over 65535 threw as `unparsable` ("That is not an
address I can read") instead of the port sentence ADR-0069 requires:

```bash
192.168.1.10:70000 => unparsable | That is not an address I can read. Write it as a domain,…
[::1]:70000 => unparsable | That is not an address I can read. Write it as a domain,…
library.example:70000 => port | A port has to be a number between 1 and 65535.
```

`withDefaultScheme`'s catch now reads the written trailing port and throws `kind: 'port'` when it
is outside 1–65535. Regression test: `electron/config.test.ts` *"a_port_the_field_cannot_mean_gets_the_port_sentence"*
extended with the IP and bracketed-IPv6 cases (red today `unparsable`).

### Whitespace-padded `.`/`..` download names escaped the download directory

`file_name_for()` in `electron/policy.ts` checked `.`/`..` before trimming and returned the trimmed
string unchecked, so a server-supplied `' .. '` became `'..'` and `join(downloadsDirectory(), name)`
resolved to the parent directory — against the function's own contract and ADR-0050:

```bash
" .. " => name ".." | insideDownloads: false
" . " => name "." | insideDownloads: false
```

The candidate is now accepted only when the cleaned value is not `.` or `..`, so such names fall
through to the URL's last segment or `'download'`. Regression test: `electron/policy.test.ts` *"a
download keeps one component of the name it was given"* extended with the padded names (red today).

### The desktop CI filter skipped the client inputs its job builds

The `desktop` job runs `npx vite build` over `index.html`/`components/index.html` and smokes the
shell against that client, but its filter matched none of `app/`, `index.html`, `components/`,
`public/` — so a client-only change skipped the job, and the README CI table repeated the same
incomplete list:

```bash
SKIPPED app/screens/LibraryScreen.tsx
SKIPPED index.html
SKIPPED public/vendor/foliate-js/paginator.js
```

The filter (and its comment), the README row and the inputs in `server/ci-filters.test.ts` now
cover the client inputs. Regression test: `server/ci-filters.test.ts` *"the desktop filter matches
the suites, scripts and configs its job runs"* extended with those five paths (red today).

### `dev:stop` and `desktop:dev` stopped listeners from any checkout

The listener branch of `findDevProcesses` skipped the `runsIn(pid, root)` check the shape branch
used, so any process on 5173/8787 anywhere on the machine was treated as this checkout's dev loop
— against the module's own rule that `/proc/<pid>/cwd` decides ownership:

```bash
would stop 101735: node -e require('http')…listen(8787,'127.0.0.1') (listening)
RC=0
```

The guard now includes `|| !runsIn(pid, root)`, keeping shape-less survivors of this checkout and
same-checkout `npm start` listeners. Regression test: `server/dev-processes.test.ts` *"a listener
on a dev port in another checkout is not ours to stop"* (red today; the sibling test proves a
same-checkout listener is still found).

### `Popover` bypassed the required `useFocusTrap`

`Popover` renders a portalled `role="dialog"` in the Overlays section, but hand-rolled Escape and
Tab and focused the panel div itself — Shift+Tab escaped to the page behind it, an outside click
sent focus to `BODY`, and the shared trap's scroll lock and focus restore never ran (AGENTS.md
hard invariant, CONVENTIONS.md):

```bash
initial focus: {"tag":"DIV","role":"dialog","label":"Filter library"}
after Shift+Tab: {"tag":"BUTTON","text":"Sign in","insidePanel":false}
after outside click: {"activeTag":"BODY","isOpener":false,"panelOpen":false}
```

`Popover` now calls `useFocusTrap(panelRef, open && position !== null, () => close())` and routes
the outside click and backdrop through `close()`, matching `DropdownMenu`. Regression test:
`e2e/sheet.spec.ts` *"the popover keeps the keyboard inside and returns focus on an outside click"*
(red today: Shift+Tab left the panel).

### Nested overlays closed together on one Escape and leaked the scroll lock

Every `useFocusTrap` instance added its own keydown listener and saved/restored
`body.style.overflow`. The app nests overlays (`BookDrawer` → `ConfirmDialog`, the reader's
annotations drawer → a card's dialog), so one Escape closed both and the cleanup order left the
page permanently unscrollable:

```bash
before Escape: {"dialogs":2,"overflow":"hidden"}
after Escape: {"dialogs":0,"overflow":"hidden"}
```

`useFocusTrap` now keeps a module-level stack of active traps: only the topmost answers Escape and
Tab, the scroll lock is reference-counted across activations and cleanups, and focus is restored
only if the opener is still connected. Regression test: `e2e/app.spec.ts` *"nested overlays close
one at a time and release the scroll lock"* (red today: one Escape closed the drawer too and the
lock stayed).

### `CoverArt`'s crescent pointed at an undeclared `--cover-bg`

The crescent motif's cut-out circle paints `fill="var(--cover-bg)"`, but `--cover-bg` was declared
nowhere (AGENTS.md: colours come from CSS variables declared in `src/index.css`), so the cut-out
resolved to `none` and the crescent never painted:

```bash
{"declaredOnRoot":"","fillAttr":"var(--cover-bg)","computedFill":"none","coverBackground":"rgb(170, 196, 188)"}
```

`CoverArt` now sets `--cover-bg: tone.bg` inline on the cover root alongside its background. No
token or palette change. Regression test: `e2e/sheet.spec.ts` *"the crescent cover cut-out paints
the jacket tone"* (red today `none` vs the jacket's rgb).

### `TableOfContents` collapse toggles were not disclosures

The collapse buttons toggled the nested list with no `aria-expanded` and no `aria-controls`, and
the list had no id — against CONVENTIONS.md's disclosure rule that every `src/` component must
satisfy:

```bash
grep exit: 1   # aria-expanded / aria-controls in TableOfContents.tsx
```

Each list now carries a stable `useId()`-based id and each toggle `aria-expanded`/`aria-controls`.
Regression test: `e2e/sheet.spec.ts` *"the table of contents collapse button is an accessible
disclosure"* (red today on missing `aria-expanded`).

### A duplicate import reordered the shelf and injected an off-page book

`useLibrary.add()` unconditionally prepended the returned book and dropped any existing row even
when the upload answered `duplicate: true` — no row was written, yet an older book jumped to the
head and a duplicate of a book on another page appeared on page one, with the count disagreeing
with the server page (ADR-0039 keeps the keyset order):

```bash
before duplicate [ 'Beta', 'Alpha' ]
after duplicate of Alpha [ 'Alpha', 'Beta' ] total 2
```

A duplicate now patches any loaded row in place (and the rail) without prepending or changing the
counts; only a real import prepends and increments. Regression tests: `e2e/app.spec.ts` *"a
duplicate import leaves the shelf order and count unchanged"* and *"a duplicate from another page
is not inserted onto page one"* (both red today).

### An edit left a book on the shelf after it stopped matching the filter

`useLibrary.replace()` patched the edited book into the shelf without re-applying `matchesQuery`,
so a title edit under an active search, or clearing `needsReview` under the Unclassified chip, left
the card on screen under a filter that excludes it, with the header count inflated (ADR-0039: the
query is the server's set):

```bash
before edit [ 'Roman History' ] total 1
client matchesQuery(edited,q) false
after edit [ 'Poems' ] total 1
```

`replace()` now re-applies `matchesQuery`: an edited book that no longer matches is dropped from
the shelf and from `total`/`totalBytes`; a known book that now matches is inserted and counted; the
rail is still patched unconditionally. Regression test: `e2e/app.spec.ts` *"an edit that leaves the
active filter takes the card and count with it"* (red today with the stale card and old total).

## Refuted

Four findings were refuted after reproduction; each failed the rule or the test ground, or both.
The reasons matter as much as the fixes:

| Finding | Why it was not a defect |
| --- | --- |
| a piped `auth:create` password is trimmed while the interactive path keeps spaces | the behaviour is real (`create-user.ts:99`), but no document, ADR or comment contract promises that piped input is preserved verbatim; the cited comment explains where answers come from and is followed by the explicit `.trim()` |
| `docs/ARCHITECTURE.md` promises OPDS from the vendored engine, which ships no OPDS module | the sentence sits under "What the engine gives for free" and describes foliate-js at the pinned commit, which does ship `opds.js` upstream; "we use a small subset" is accurate |
| docs-only Markdown PRs skip `npm test`, which reads some Markdown | the split is the documented, accepted CI classification (ADR-0016): `build`/`smoke` on code changes, `docs` on Markdown, and AGENTS.md says `npm test` when `server/` changed |
| the token guard's inline-hex rule never applies to `.html` targets | the guard's own contract explicitly scopes inline hex to `.tsx` (`README.md`, `scripts/check-tokens.mjs:34-38`); the finding quoted a broader paraphrase |

## Gates

| Gate | Before | After |
| --- | --- | --- |
| `npm run check:docs` | 2438 checks | 2523 checks (the report's own ADR citations included) |
| `node scripts/check-links.mjs` | pass, 125 links | pass, 125 links |
| `npm run check:tokens` | pass | pass |
| `npm test` | 205 pass | 223 pass |
| `npm run test:smoke` | 41 pass | 48 pass |
| `npm run desktop:check` | 63 pass | 63 pass (assertions extended) |
| `npm run desktop:smoke` | window + subframe suites ok | window + subframe suites ok |
| `npm run build` | pass | pass |

`npm run desktop:smoke` was run end to end on this machine: both suites printed `desktop: ok` and
`frame: ok`.

## What this did not close

- Migration 20 clears and rebuilds `book_search` once on the next open of an older library. It is
  a one-time cost on a large catalogue; no measurement on the real library was taken here.
- The nested-overlay fix is a stack inside `useFocusTrap`: an overlay that renders a dialog without
  the shared trap would not join it. The static guards cover `DropdownMenu` and `Popover`; no gate
  asserts every portalled dialog uses the trap.
- `server/dev-processes.test.ts` exercises the listener branch against an ephemeral port in a
  temporary checkout; the two default ports (5173/8787) were not exercised on a shared machine.
- The audit did not re-open the prior sweep's recorded gaps (the `tmp/`-to-rename crash window and
  the throttle key's single-proxy assumption).

## Reproducing

Each fix is guarded by a check that fails when it is undone, so none of this needs to be
remembered by hand:

```bash
node scripts/check-docs.mjs      # the cover/tombstone wording, the vendored ADR citations, the html walk
node scripts/check-tokens.mjs    # the token guard still passes over the changed components
node scripts/check-links.mjs     # every relative link in the docs
npm test                         # the server, guard and electron-adjacent tests this sweep added
npx playwright test              # the popover, crescent, TOC, nested overlays and shelf fixes
npm run desktop:check            # the port sentence and the download name
npm run desktop:smoke            # the shell suites still open and guard their windows
```

A guard rule is a canary, not a proof: it greps the sentence it knows how to read, so a paraphrase
escapes it. That is the trade the file already makes — the failure it catches is the one that
happens, a document left behind when the code moved.
