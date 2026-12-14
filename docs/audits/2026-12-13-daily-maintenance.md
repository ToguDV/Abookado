# Daily maintenance audit — 2026-12-13

The Android client this audit exercised was retired by ADR-0095; the findings below are kept as
written, because an audit is a record of what was found in the tree at the time.

A scheduled audit of the tree at `0ced406` (v0.9.1): data persistence, documentation and
architecture. It looked only for defects a green tree can hide — a promise a document makes that
the code does not keep, work that can be lost or corrupted, a guard that does not guard what it
says it guards. Style preferences are out of scope; so is anything no gate could express as a
test.

**Result.** 33 findings raised: 15 refuted by their own skeptics without a fix, 2 duplicates of
another finding, 16 adopted. Those 16 became 15 changes (the two CSRF findings are one correction),
and a 16th defect was surfaced by a skeptic while refuting something else. Each change carries a
regression test that was red before it and green after.

A finding was only filed with a command whose output showed it. A fix was only filed with a test
that failed on the code before it. Both directions are below.

## Method

Nine auditors, each over one area and read-only, returning at most five findings with a command
and its real output. Every finding then went to two skeptics with different jobs: one re-ran the
evidence from scratch instead of reading the auditor's transcript, the other looked for the
sentence in this repository that makes the behaviour wrong, asked whether the proposed test could
be red today and green after the minimal fix, and checked the fix against the ADRs it touches. A
finding needed both skeptics to let it stand; a skeptic's default was refutation.

That second skeptic is why a third of the findings died: a plausible observation is not a defect
until a document, an ADR or a guard here says the current behaviour is wrong. `compose` forwarding
11 of the 16 variables `server/config.ts` reads is true and is not a defect — `.env.example` says
in its own header that the container does not read most of the file. A missing snapshot re-check
in `closeDatabase` is true and is not reachable through any connection this repository opens.
Both are recorded under *Refuted* with the reason.

## Persistence

### An edit made offline was destroyed when the create's answer was lost

`mobile/lib/offline/sync.ts` marked a queued create `live` only from `onCreateSent`, which runs
only when the POST's *answer* arrives. When the POST landed and the answer did not (the 20 s
request timeout, or the app killed inside it), the entry stayed a create while the library held
the row. Editing the note then wrote the queue entry and nothing else; the next flush replayed it
as a POST, `server/reader/repository.ts` answered with the stored, older row, the comparison saw
no change, and `commitAnnotationSent` deleted the entry and wrote the old words over the local
row. The text existed nowhere, with no pending badge and nothing counted in the refusals. ADR-0073
states the rule this broke: an entry the library already holds replays as a patch.

The fix turns the answer into a patch, but only one it can *order*: a queued copy that is strictly
newer than the row's own content capture is an edit the library has not heard, and it goes out as
a PATCH carrying that capture, so the server's forward-only rule decides between this phone and a
device that edited later (ADR-0040, ADR-0078). That needed a field the row already stored but the
wire withheld: `ReaderAnnotation.capturedAt`, now read back beside the progress capture. Without
it, three different situations look identical — the server's own note normalisation, this phone's
edit, and another device's newer edit — and the naive fix sent this phone's stale copy over the
desktop's newer one, leaving the newer device's capture on text it no longer described.

Regression tests: `mobile/test/offline.test.ts` "a create whose answer was lost replays as a patch
and keeps the edit made meanwhile", "a note the library normalised is not a second write" (one
create, no patch), "an edit another device captured later is not overwritten", and the wire's own
`server/reader.test.ts` "an annotation created with a capture answers with it".

```bash
npm --prefix mobile test      # 123 pass; before the fix the first test's call list was ['create:a']
```

### A cover was rewritten in place, so a GET could serve a fragment of the jacket

`server/catalogue/routes.ts` published a cover with `writeBytes` — a bare `writeFile` that
truncates the target first — onto a path the row may already name (the same picture uploaded
twice names one path; two tabs sending one upload race). A GET landing in that window answered a
fragment: reproduced 20 times out of 20 with a 4.3 MB jacket, bodies of 524288, 1048576 and
2097152 bytes. A write that died left a truncated file the row names, which `npm run gc` can never
reclaim. The repository already had the atomic primitive — `replaceBytes`, which stages in
`data/tmp/` and renames, and ADR-0075 says files are written through it — and neither cover call
site used it.

Fixed at both call sites. Regression test: `server/cover.test.ts` "rewriting a jacket swaps the
file, so no reader sees a truncated one" asserts the stored path's inode changes across two PUTs
(the deterministic form of the race) and that the bytes are whole.

A first cut of this fix hoisted the tag and the policy above the read that can fail, which made the
route's own "the file vanished" `404` carry the jacket's `ETag` and a 24-hour `private` policy — a
cacheable error a client would revalidate to a `304` for the rest of the day, defeating the instance
hook's "an error is never cacheable". Caught in review; the pair now goes on the `304` branch and on
the success path only, and `server/cover.test.ts` "a jacket whose file vanished answers a 404 nothing
may cache" holds it.

```bash
npx tsx --test server/cover.test.ts
```

### `npm run gc -- --delete` could unlink a file a row had just been committed for

The pass listed the orphans once, read the 15-minute age guard from that same snapshot, and then
unlinked, with no re-read of the table. An import that renamed its bytes over a listed path and
inserted its row in between left a committed book whose file the pass deleted and reported clean;
because uploads dedupe by SHA-256, re-uploading could not repair it. `server/catalogue/orphans.ts`
described this hazard in its own comment.

A first cut re-read the table just before the unlink, which narrows the window without closing it —
review reproduced a commit landing between that read and the unlink, and the file was still gone. The
delete step now has two phases: `reclaimOrphans` stages each candidate into `tmp/` with a rename,
re-reads the table, renames back anything a row names now, and unlinks only its own staged copies.
An import that commits at any point after the staging writes onto a path this pass no longer holds,
so the unlink cannot take its bytes. Regression tests: `server/gc.test.ts` "a blob whose import
commits after the listing is not deleted", "a row committed while the pass is staging gets its bytes
back" (which asserts the path is already free at the re-read), and "a blob no row names and old
enough is still removed" (so the fix does not simply disable deletion).

```bash
npx tsx --test server/gc.test.ts
```

The deletion itself has no API before the fix, so its pre-fix red is the missing export; the data
loss was reproduced separately by replaying today's exact sequence (list, commit a row, unlink)
against a temp data root.

### A cover's `304` threw away the cache policy the `200` had just promised

The cover route answers `private, max-age=86400` deliberately and answers a `304` at all only for
bytes the client already holds — but the `304` carried only the tag, so the instance's `onSend`
hook filled `no-store`. RFC 9111 lets a `304`'s `Cache-Control` replace the stored one, so every
revalidation told the browser to drop the jacket the ETag existed to keep. ADR-0020 promises the
hook only fills the header when the route did not set a policy.

Fixed by setting the tag and the policy together before the `if-none-match` branch, so both the
stored jacket and the `?w=` rendition carry it. Regression test: `server/books.test.ts` asserts
the `304`'s policy equals the `200`'s, and that a rendition's `304` answers the same policy.

```bash
npx tsx --test server/books.test.ts
```

### The login throttle could be keyed by a header the client writes

With `TRUST_PROXY=true` — the documented production shape, pinned by `docker-compose.yml` —
Fastify takes `request.ip` from the **leftmost** `X-Forwarded-For` entry, which is the value the
client sends, and both throttled routes keyed on `request.ip`. Rotating that header bought a fresh
budget per guess, and each guess is one scrypt call on a one-core box, while four documents
promise ten failures per address.

Fixed with `clientAddress(request, trustProxy)`: with a proxy configured the key is the rightmost
forwarded entry — the address that proxy appended — and with no proxy it is the socket address and
the header is ignored. Review showed this is only right for a proxy that *appends*: a hand-written
`X-Forwarded-For: $remote_addr, $http_x_forwarded_for` prepends, and then the rightmost entry is the
client's own again. The deployment recipe now carries the `proxy_set_header` line and says what a
second proxy or a missing header does to the budget. Not
`trustProxy: <number>`, which fastify 5.12.8 treats as `false` and would key every client on the
proxy container. Regression tests in `server/auth.test.ts`: a rotated leftmost entry still hits
`429` on the fourth attempt with exactly one row keyed `203.0.113.9`; without a trusted proxy an
`X-Forwarded-For` header does not move the key; and the helper's parsing table (IPv4 with a port,
bracketed IPv6, repeated headers, empty header).

```bash
npx tsx --test server/auth.test.ts
```

## Documentation

Nine false claims were corrected. Each is now guarded by a rule in `scripts/check-docs.mjs`, and
the guard's own failure was the red test — these are the lines it printed before the fixes:

```
  .github/workflows  [ci-typecheck]  package.json's typecheck runs `tsc -p tsconfig.e2e.json`; no workflow does, so the build gate is green here and red on main
  .github/workflows/ci.yml  [ci-filter]  e2e/app.spec.ts starts neither `build` nor `smoke`: the `code` filter does not match it, and it is an input the browser suite runs
  .github/workflows/ci.yml  [ci-filter]  e2e/env.ts starts neither `build` nor `smoke` …
  .github/workflows/ci.yml  [ci-filter]  playwright.config.ts starts neither `build` nor `smoke` …
  docs/API.md  [api-auth-me]  the `GET /api/auth/me` row says "requires it"; the route answers `request.device ?? request.session`, so a bearer opens it …
  docs/API.md:36  [api-csrf]  "every mutating route only accepts" is false: server/catalogue/routes.ts accepts multipart …
  docs/ARCHITECTURE.md:169  [api-csrf]  "JSON-only mutations" is false: server/catalogue/routes.ts accepts multipart …
  docs/API.md:105  [api-genre]  the paragraph promises the genres and the totals unconditionally; `sort=reading` answers its own length and an empty facet (ADR-0039) …
  docs/BACKLOG.md:35  [backlog-release]  this bullet's newest tag is not v0.9.1, the version in package.json …
  docs/DEPLOYMENT.md:42  [deploy-covers]  "`books/` and `covers/` are content-addressed" — a cover is named by the book hash, not by its own bytes …
  docs/DEPLOYMENT.md:89  [deploy-covers]  "they are content-addressed" …
  docs/DEPLOYMENT.md:111  [deploy-covers]  "they are content-addressed" …
  docs/API.md:212  [api-annotation-id]  the route validates the UUID's shape, not its version … so "v4 UUID" is a rejection a client cannot rely on
  electron/probe.ts:42  [source-worker]  "the worker is what makes" describes the service worker ADR-0064 retired …
```

What each one was, in one line:

- **CI's build job was not the gate it claimed.** Its own comment says it is `npm run build` split
  into steps; `npm run build` runs four typecheck projects and the job ran two, leaving
  `tsconfig.e2e.json` — the only project that covers `e2e/` and `playwright.config.ts` — to no
  workflow at all. A step was added.
- **The browser suite's own files started neither job that runs it.** The `code` filter matched no
  path under `e2e/` and not `playwright.config.ts`, so a PR that edited a spec started only the
  unrelated image build. Both are in the filter now, and the README CI table matches the YAML.
- **The auth table called `GET /api/auth/me` cookie-only** while the route answers the credential
  that authenticated, and both shipped clients call it with a bearer.
- **The reason given for having no CSRF token was false.** Two uploaded routes accept only
  multipart — the one body a cross-site form sends without a preflight — so the control is the
  `SameSite=Lax` cookie and nothing else. Corrected in `docs/API.md` and `docs/ARCHITECTURE.md`,
  and recorded as ADR-0092 because ADR-0017's Decision text carries the same wrong argument; its
  Status line points at the correction and the body keeps its text.
- **The catalogue page's facet promise had no exception** for `sort=reading`, which answers its
  own length, its own bytes and an empty facet rather than pay for a library-wide count. The
  `BookListResponse` field comments had the same hole.
- **The backlog's release record stopped seven tags back** (v0.3.2 against a 0.9.1 tree), and it
  still listed "cut the first tag with the `android` job" as outstanding work that had already
  happened — v0.4.0 was the first tag to run that leg, failed, and was moved to the CI fix.
- **The backup recipe called `covers/` content-addressed and never rewritten.** A cover is named
  by the *book's* digest and `covers:cap` rewrites that very path. Corrected to say what is true:
  a book is content-addressed; a cover is a whole file replaced by rename.
- **The annotation-id promise claimed a version check** the route does not perform: the pattern
  validates the 36-character shape, so the nil UUID is stored with a `201`.
- **A shell comment sold a service worker that ADR-0064 retired** as the reason a saved book opens
  while the server is down. The behaviour is real, the reason is not.

## Architecture and the visual system

- **The inline-colour rule matched one spelling.** `#[0-9A-Fa-f]{6}` saw `#1B211B` and not `#fff`
  or `#1B211BFF`, so a documented invariant ("hex fails the token guard", ADR-0001) let two
  spellings through. A first cut widened the pattern to a bare `#` plus three to eight hex
  characters, which review broke immediately: `href="#add"`, an SVG `url(#fade)` and a `#1234` in a
  comment are not colours and all became failures. The literal now has to stand where a colour goes,
  beside a property that paints one (`color`, `background`, `border…`, `fill`, `stroke`, a shadow),
  with no `.ts`/`rgb()` scope creep — no document promises those. Guarded by
  `server/token-guard.test.ts`, which runs the real script against a fixture tree and asserts its
  exit status for each spelling and for the three hashes that paint nothing.
- **The settings swatch for the paper theme painted from a mode-varying token.** The reading-theme
  comment says these previews keep their colour in both themes, but `.reader-preview-paper` read
  `--page`/`--ink`, which `.dark` redefines, while the reader paints paper from `--reader-paper-*`.
  In dark mode the swatch showed a page the reader would never paint. All three previews now read
  their `--reader-<theme>-*` token, and the guard rejects a block that reaches for a surface token.
  This one came from a skeptic's correction while refuting a different finding. Its first rule
  matched one shape and flagged focus rings; review showed it missed a shared selector list, a
  descendant selector and a pseudo-element, so it now reads any block whose selector list names a
  preview and only the properties that paint.

## Refuted

Fifteen findings were refuted after reproduction, and two more were duplicates of a finding above
(their rows stay, marked *filed twice*). The reasons matter as much as the fixes: each one is a claim that reads like a defect and
is not one.

| Finding | Why it was not a defect |
| --- | --- |
| the 12 px floor has no guard | the promise is that nothing *renders* below 12 px, and the tree keeps it: every named step and every `clamp()` minimum is ≥ 12. A future gap in coverage, not a violated promise |
| arbitrary values are unenforced on the web | same shape: the guard bans what the docs list; `[NNpx]` outside Tailwind's text utilities was never in that list |
| reading themes duplicate their hex in CSS | the token file is where literals are declared; the values are byte-identical. The real defect was the *paper* preview, found separately |
| `closeDatabase` swallows a blocked checkpoint | reachable only by a second process holding an open read transaction across the whole `busy_timeout`; the backup recipe's `db.backup()` releases its read lock between steps (measured on a 420 MB database), and the docs already switch the operator to the snapshot recipe when a `-wal` survives |
| the compose stack ignores five documented knobs | true and not a defect: `.env.example` warns in its header that the container does not read most of the file |
| three components have no specimen | the registry lists what the sheet must *render as a stage*; these three are compositions already exercised inside another specimen |
| ADR-0091 measured on an emulator | the ADR says so and says the emulator could not witness the flicker; ADR-0068's own Consequences keep a historical measurement on the record while retiring the method |
| the docs guard's source half never runs in CI | the docs job's filter is defined by the guard that consumes it, and a wrong citation still resolves in the app's project |
| the skeleton shelf copies the shelf's ladder | it never copied it — it is one fixed size taken from the sheet's `SkeletonSpecimen`, and the proposed test would have failed at the commit ADR-0029 was accepted |
| the reader palette hand-rolls two buttons | one is a real duplicate worth folding into `Button`; the other has no shipped equivalent (the sheet has no swatch control). A style observation, so it was left alone rather than "fixed" into a fake equivalence |
| `GET /api/auth/devices` lists expired tokens | "live" is the list of minted, unrevoked devices; revocation is the stamp that removes one |
| the data model omits `book_search` | the section documents the *rows*, and the FTS table has its own line elsewhere |
| 24 ADRs carry a bare status line | the guard derives the index from that line and every row matches; an amendment note is a judgement, not a drifted fact |
| the cover `304` sets `no-store` | the same defect as the cache-policy finding above, filed twice |
| the cap pass rewrites a cover path | the same defect as the `covers/` wording finding above, filed twice |
| `#fff`/`rgb()`/`.ts` colours all escape the guard | only the `.tsx` spelling is a documented promise; the rest is scope creep |
| a `/api/auth/me` bearer is undocumented | false — `docs/API.md` says either credential opens every guarded route; only the table cell contradicted it |

## Gates

| Gate | Before | After |
| --- | --- | --- |
| `npm run check:docs` | 14 failures | 0 (2545 checks) |
| `npm run check:tokens` | pass, with two holes | pass, holes closed |
| `npm test` | 174 pass | 195 pass |
| `npm run test:mobile` | 119 pass | 123 pass |
| `npm run typecheck` | pass | pass |
| `npm run typecheck:mobile` | pass | pass |
| `npm run build` | pass | pass |

## What this did not close

- A write that crashes between `tmp/` and its rename leaves a file no pass collects: `gc` walks
  `books/` and `covers/`, and since covers are now staged there too, ADR-0075's known-gap sentence
  ("a crashed upload") is narrower than the tree. Reported, not fixed — collecting `tmp/` is a
  change to `gc`'s contract, not a bug fix.
- The throttle key is right for the deployment this repository documents (one proxy, appending).
  Two proxies share a budget, and a prepending proxy hands the client its own key; both are now
  stated where the owner configures the proxy, and neither fails loudly.
- `writeBytes` (server/catalogue/storage.ts) is now used by tests only, since both cover call sites
  moved to `replaceBytes`. Left in place: it is the primitive a fixture plants bytes with.

## Reproducing

Each fix is guarded by a check that fails when it is undone, so none of this needs to be
remembered by hand:

```bash
node scripts/check-docs.mjs      # the nine documentation claims above
node scripts/check-tokens.mjs    # the hex spellings and the reading-theme previews
npm test                         # the cover write, the cover 304, gc's re-read, the throttle key
npm --prefix mobile test         # the lost create answer
```

A guard rule is a canary, not a proof: it greps the sentence it knows how to read, so a paraphrase
escapes it. That is the trade the file already makes — the failure it catches is the one that
happens, a document left behind when the code moved.
