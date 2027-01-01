# Decisions

Append-only. New decisions go at the bottom with the next number; never rewrite an accepted one.
If a decision is reversed, add a new ADR that supersedes it and mark this one `Superseded by
ADR-XXXX`. Each entry carries the evidence that justified it, because the reason is the part that
disappears first.

Each ADR is one file under `docs/adr/`; the table below is the index.

## Adding an ADR

1. Take the next number — one more than the last row — and create
   `docs/adr/ADR-####-<slug>.md`: the slug is four to six words of the title, lowercased,
   hyphenated, ASCII.
2. Open the file with `# ADR-#### — <title>`, then `**Status** Accepted · YYYY-MM-DD`. A later
   amendment is noted on that status line, in the style ADR-0012 and ADR-0043 use —
   ` · the web half retired by ADR-0064` — and a reversed decision sets it to
   `Superseded by ADR-####`; the accepted text is never rewritten.
3. Keep the sections the decision needs — **Context**, **Decision**, **Consequences** and any
   extra one that carries the evidence, such as **Rejected** or **Measured** — with the test,
   the measurement or the command that justified them. Cite another decision as `ADR-00XX`,
   never as a link.
4. Add the row below, in numeric order.
5. To reverse one, do not rewrite it: add the new ADR and set the old file's status to
   `Superseded by ADR-####`.

Superseded entries stay in place: the ADRs are append-only and only the status changes. A new
decision gets the next number and a new file, then a row here.

## Index

| # | Date | Status | Decision |
| --- | --- | --- | --- |
| [ADR-0001](./adr/ADR-0001-design-tokens-instead-of-arbitrary-utilities.md) | 2026-11-29 | Accepted | Design tokens instead of arbitrary utilities |
| [ADR-0002](./adr/ADR-0002-12-px-is-the-typographic-floor.md) | 2026-11-29 | Accepted | 12 px is the typographic floor |
| [ADR-0003](./adr/ADR-0003-palette-json-is-the-single-source.md) | 2026-11-29 | Accepted | `palette.json` is the single source of the five brand colours |
| [ADR-0004](./adr/ADR-0004-no-external-images-no-gradients-covers.md) | 2026-11-29 | Accepted | No external images, no gradients; covers are generated |
| [ADR-0005](./adr/ADR-0005-components-are-controlled-by-default.md) | 2026-11-29 | Accepted | Components are controlled by default |
| [ADR-0006](./adr/ADR-0006-the-sheet-simulates-upload-and-reading.md) | 2026-11-29 | Accepted | The sheet simulates upload and reading on purpose |
| [ADR-0007](./adr/ADR-0007-foliate-js-as-the-reading-engine.md) | 2026-11-29 | Accepted | `foliate-js` as the reading engine |
| [ADR-0008](./adr/ADR-0008-reading-is-client-side-the-server.md) | 2026-11-29 | Accepted | Reading is client-side; the server only serves bytes |
| [ADR-0009](./adr/ADR-0009-vendor-foliate-js-pdf-js.md) | 2026-11-29 | Accepted | `vendor/foliate-js/pdf.js` is patched for Vite |
| [ADR-0010](./adr/ADR-0010-positions-and-annotations-are-keyed.md) | 2026-11-29 | Accepted | Positions and annotations are keyed by book id, never by format |
| [ADR-0011](./adr/ADR-0011-single-user-authentication-no-registration.md) | 2026-11-29 | Accepted | Single-user authentication, no registration |
| [ADR-0012](./adr/ADR-0012-offline-is-explicit-per-book-last.md) | 2026-11-29 | Amended | Offline is explicit per book, last write wins |
| [ADR-0013](./adr/ADR-0013-node-ts-sqlite-on-the-server.md) | 2026-11-29 | Accepted | Node/TS + SQLite on the server |
| [ADR-0014](./adr/ADR-0014-accept-full-file-downloads-for-now.md) | 2026-12-03 | Superseded by ADR-0033 | Accept full-file downloads for now |
| [ADR-0015](./adr/ADR-0015-the-prototype-was-removed-the-engine.md) | 2026-11-29 | Accepted | The prototype was removed; the engine is documented, not vendored |
| [ADR-0016](./adr/ADR-0016-selective-ci-and-a-protected-main.md) | 2026-11-29 | Accepted | Selective CI, and a protected `main` |
| [ADR-0017](./adr/ADR-0017-authentication-ships-as-fastify-sqlite-sessions.md) | 2026-11-29 | Accepted | Authentication ships as Fastify + SQLite sessions |
| [ADR-0018](./adr/ADR-0018-imports-are-parsed-locally-stored.md) | 2026-11-29 | Accepted | Imports are parsed locally, stored by hash, and never trusted |
| [ADR-0019](./adr/ADR-0019-the-app-composes-the-sheet.md) | 2026-11-29 | Accepted | The app composes the sheet, with the real jacket on top |
| [ADR-0020](./adr/ADR-0020-book-files-are-streamed.md) | 2026-11-29 | Accepted | Book files are streamed from a guarded route, with a content-hash `ETag` |
| [ADR-0021](./adr/ADR-0021-the-engine-is-vendored-under-public.md) | 2026-11-29 | Amended | The engine is vendored under `public/`, loaded as a module script |
| [ADR-0022](./adr/ADR-0022-reading-memory-is-per-book-last.md) | 2026-11-29 | Accepted | Reading memory is per book, last write wins |
| [ADR-0023](./adr/ADR-0023-progress-is-ordered-by-the-clients.md) | 2026-11-29 | Accepted | Progress is ordered by the client's capture time, in a second column |
| [ADR-0024](./adr/ADR-0024-annotation-identity-is-positional.md) | 2026-11-30 | Accepted | Annotation identity is positional, and the engine keeps one paint per CFI |
| [ADR-0025](./adr/ADR-0025-the-app-reuses-the-sheet.md) | 2026-11-30 | Accepted | The app reuses the sheet; a gap is an extension, not a fork |
| [ADR-0026](./adr/ADR-0026-the-list-carries-the-reading-position.md) | 2026-11-30 | Accepted | The list carries the reading position, and the shelf is the sheet's |
| [ADR-0027](./adr/ADR-0027-the-application-owns-the-sheet-moves.md) | 2026-11-29 | Accepted | The application owns `/`, the sheet moves to `/components` |
| [ADR-0028](./adr/ADR-0028-the-browser-is-the-spine-shelf.md) | 2026-11-30 | Superseded by ADR-0029 | The browser is the spine shelf, in rows |
| [ADR-0029](./adr/ADR-0029-the-browser-is-the-sheets-shelf.md) | 2026-11-30 | Accepted | The browser is the sheet's shelf, in rows |
| [ADR-0030](./adr/ADR-0030-the-browser-suite-drives-the-real.md) | 2026-12-01 | Accepted | The browser suite drives the real app, with files the engine can open |
| [ADR-0031](./adr/ADR-0031-the-shell-is-a-service-worker.md) | 2026-12-02 | Superseded by ADR-0064 | The shell is a service worker; a book is offline only when saved |
| [ADR-0032](./adr/ADR-0032-the-reading-rail-belongs.md) | 2026-12-02 | Accepted | The reading rail belongs to the jacket, and reads over it |
| [ADR-0033](./adr/ADR-0033-a-pdf-is-read-by-ranges.md) | 2026-12-03 | Accepted | A PDF is read by ranges; an EPUB stays a download |
| [ADR-0034](./adr/ADR-0034-a-fixed-layout-page-paints.md) | 2026-12-04 | Accepted | A fixed-layout page paints in its own document, and a PDF highlight is a range CFI |
| [ADR-0035](./adr/ADR-0035-the-sheet-is-smoke-tested.md) | 2026-12-05 | Accepted | The sheet is smoke-tested from its own registry |
| [ADR-0036](./adr/ADR-0036-pdf-js-is-warmed-when.md) | 2026-12-05 | Superseded by ADR-0064 | pdf.js is warmed when a PDF is saved, not at install |
| [ADR-0037](./adr/ADR-0037-an-annotations-id-is-minted-where.md) | 2026-12-06 | Accepted | An annotation's id is minted where the annotation is created |
| [ADR-0038](./adr/ADR-0038-a-genre-is-a-closed-set.md) | 2026-12-07 | Accepted | A genre is a closed set derived once, and the owner can overrule it |
| [ADR-0039](./adr/ADR-0039-the-shelf-is-a-page.md) | 2026-12-08 | Accepted | The shelf is a page, and the cursor is the last book it showed |
| [ADR-0040](./adr/ADR-0040-two-offline-readers-converge-by-id.md) | 2026-12-08 | Amended | Two offline readers converge by id, and a delete leaves a tombstone |
| [ADR-0041](./adr/ADR-0041-a-session-slides-on-a-budget.md) | 2026-12-08 | Accepted | A session slides on a budget, and a login failure is a row |
| [ADR-0042](./adr/ADR-0042-a-compressed-pdf-cross-reference.md) | 2026-12-08 | Accepted | A compressed PDF cross-reference is decoded with `node:zlib`, not with a parser |
| [ADR-0043](./adr/ADR-0043-a-saved-book-carries-its-annotated.md) | 2026-12-01 | Amended | A saved book carries its annotated set, and every accepted write keeps it current |
| [ADR-0044](./adr/ADR-0044-the-owner-may-put-their-own.md) | 2026-12-01 | Amended | The owner may put their own image on a jacket, and the file's cover stays underneath |
| [ADR-0045](./adr/ADR-0045-a-pdfs-cover-is-page-one.md) | 2026-12-02 | Accepted | A PDF's cover is page one, painted by the renderer the reader already ships |
| [ADR-0046](./adr/ADR-0046-a-search-is-an-index-not.md) | 2026-12-02 | Accepted | A search is an index, not a scan; a page's totals are not a join |
| [ADR-0047](./adr/ADR-0047-the-annotation-list-is-a-page.md) | 2026-12-02 | Accepted | The annotation list is a page, and the cursor is the order |
| [ADR-0048](./adr/ADR-0048-a-spent-login-budget-admits.md) | 2026-12-02 | Accepted | A spent login budget admits a probe instead of shutting the door |
| [ADR-0049](./adr/ADR-0049-one-container-serves-both-surfaces.md) | 2026-12-02 | Accepted | One container serves both surfaces, and the proxy is the owner's |
| [ADR-0050](./adr/ADR-0050-the-desktop-app-is-a-window.md) | 2026-12-06 | Accepted | The desktop app is a window over the server, not a second copy |
| [ADR-0051](./adr/ADR-0051-the-desktop-shell-is-electron.md) | 2026-12-06 | Accepted | The desktop shell is Electron, and the product decision is ADR-0050's |
| [ADR-0052](./adr/ADR-0052-a-cover-is-stored.md) | 2026-12-06 | Accepted | A cover is stored at the size it is drawn at, not at the size it arrived |
| [ADR-0053](./adr/ADR-0053-a-jacket-is-drawn.md) | 2026-12-07 | Accepted | A jacket is drawn at the size it is read, and served at the size it is drawn |
| [ADR-0054](./adr/ADR-0054-a-release-is-a-tag-release.md) | 2026-12-10 | Accepted | A release is a tag: `release.yml` packages what CI already proved |
| [ADR-0055](./adr/ADR-0055-a-failed-library-load-puts.md) | 2026-12-10 | Accepted | A failed library load puts the connect window back, classified |
| [ADR-0056](./adr/ADR-0056-one-tag-three-operating-systems.md) | 2026-12-10 | Accepted | One tag, three operating systems: the release matrix packages macOS and Windows, unsigned |
| [ADR-0057](./adr/ADR-0057-a-relocate-only-clears-the-palette.md) | 2026-12-10 | Accepted | A relocate only clears the palette when the page actually changed |
| [ADR-0058](./adr/ADR-0058-the-palette-anchor-scales.md) | 2026-12-10 | Accepted | The palette anchor scales by the frame's own transform, read live |
| [ADR-0059](./adr/ADR-0059-a-handle-drag-is-not.md) | 2026-12-11 | Accepted | A handle drag is not a page swipe, and the swipe waits its turn |
| [ADR-0060](./adr/ADR-0060-a-selection-change-under-a-held.md) | 2026-12-11 | Accepted | A selection change under a held finger never turns the page |
| [ADR-0061](./adr/ADR-0061-a-touch-that-starts.md) | 2026-12-11 | Accepted | A touch that starts on a handle is handle work from the first move |
| [ADR-0062](./adr/ADR-0062-a-slow-deliberate-swipe-turns.md) | 2026-12-11 | Accepted | A slow deliberate swipe turns the page; steady keeps its selection stand-downs |
| [ADR-0063](./adr/ADR-0063-a-swipe-settles-with-a-slide.md) | 2026-12-11 | Accepted | A swipe settles with a slide, across sections too |
| [ADR-0064](./adr/ADR-0064-the-browser-is-the-desktop-renderers.md) | 2026-12-11 | Accepted | The browser is the desktop renderer's surface; the PWA is retired |
| [ADR-0065](./adr/ADR-0065-an-android-client-expo-prebuild.md) | 2026-12-11 | Superseded by ADR-0095 | An Android client: Expo prebuild, the native Readium engine, a token per device |
| [ADR-0066](./adr/ADR-0066-two-position-dialects-share-one-shelf.md) | 2026-12-11 | Superseded by ADR-0095 | Two position dialects share one shelf |
| [ADR-0067](./adr/ADR-0067-the-android-release-is-signed.md) | 2026-12-11 | Superseded by ADR-0095 | The Android release is signed in CI and publishes APK and AAB |
| [ADR-0068](./adr/ADR-0068-no-emulators-on-this-pc-githubs.md) | 2026-12-11 | Superseded by ADR-0095 | No emulators on this PC; GitHub's runners may still use one |
| [ADR-0069](./adr/ADR-0069-the-port-is-its-own-field.md) | 2026-12-11 | Amended | The port is its own field, in both clients' setup |
| [ADR-0070](./adr/ADR-0070-a-written-scheme-keeps-its-own.md) | 2026-12-11 | Accepted | A written scheme keeps its own port; only a bare host gets 8787 |
| [ADR-0071](./adr/ADR-0071-an-address-is-asked-before.md) | 2026-12-11 | Accepted | An address is asked before a password is |
| [ADR-0072](./adr/ADR-0072-opening-a-book-reads-the-position.md) | 2026-12-11 | Amended | Opening a book reads the position; a locator is listed by its text |
| [ADR-0073](./adr/ADR-0073-an-offline-write-is-one-durable.md) | 2026-12-12 | Superseded by ADR-0095 | An offline write is one durable step, and a refused flush is said out loud |
| [ADR-0074](./adr/ADR-0074-a-commit-is-fsynced.md) | 2026-12-12 | Accepted | A commit is fsynced, and a backup is a snapshot, not a tar of a live WAL |
| [ADR-0075](./adr/ADR-0075-a-blob-is-deleted-only-when.md) | 2026-12-13 | Accepted | A blob is deleted only when no row names it, and an orphan is reclaimed by a pass |
| [ADR-0076](./adr/ADR-0076-a-locator-is-painted-only-where.md) | 2026-12-11 | Superseded by ADR-0095 | A locator is painted only where its context is unique |
| [ADR-0077](./adr/ADR-0077-section-is-the-spine-index.md) | 2026-12-12 | Amended | `section` is the spine index in both dialects |
| [ADR-0078](./adr/ADR-0078-a-note-body-is-ordered.md) | 2026-12-13 | Accepted | A note body is ordered by its capture, like every other reader write |
| [ADR-0079](./adr/ADR-0079-the-store-knows-its-server.md) | 2026-12-13 | Superseded by ADR-0095 | The store knows its server, and change-server is not how a write is lost |
| [ADR-0080](./adr/ADR-0080-a-cover-write-names-the-version.md) | 2026-12-13 | Accepted | A cover write names the version it was decided against |
| [ADR-0081](./adr/ADR-0081-a-sign-out-the-server-never.md) | 2026-12-14 | Accepted | A sign-out the server never saw is reported, not assumed |
| [ADR-0082](./adr/ADR-0082-the-create-clamp-is-spent.md) | 2026-12-14 | Accepted | The create clamp is spent at the first insert, and a bound cannot revive a tombstone |
| [ADR-0083](./adr/ADR-0083-an-annotation-says-where-it.md) | 2026-12-12 | Accepted | An annotation says where it is, never which reader made it |
| [ADR-0084](./adr/ADR-0084-a-saved-position-reopens.md) | 2026-12-12 | Amended | A saved position reopens in its chapter, and the fraction only places the page |
| [ADR-0085](./adr/ADR-0085-an-opening-is-not-a-capture.md) | 2026-12-15 | Superseded by ADR-0095 | An opening is not a capture, and the rule is a tolerance, not a key |
| [ADR-0086](./adr/ADR-0086-a-locator-reopens-on-its-chapter.md) | 2026-12-12 | Superseded by ADR-0095 | A locator reopens on its chapter; another engine's fraction never places it |
| [ADR-0087](./adr/ADR-0087-a-position-carries-the-chapter-it.md) | 2026-12-12 | Amended | A position carries the chapter it sits in, and an ordinal is not the chapter |
| [ADR-0088](./adr/ADR-0088-a-saves-answer-never-ends.md) | 2026-12-15 | Accepted | A save's answer never ends the selection the tap did not make |
| [ADR-0089](./adr/ADR-0089-a-chapters-own-fraction.md) | 2026-12-12 | Amended | A chapter's own fraction is the only page scale two engines share |
| [ADR-0090](./adr/ADR-0090-a-cfi-is-painted-by-its-excerpt.md) | 2026-12-13 | Accepted | A CFI is painted by its excerpt, anchored to its chapter |
| [ADR-0091](./adr/ADR-0091-a-drag-is-not-a-page-turn.md) | 2026-12-13 | Superseded by ADR-0095 | A drag is not a page turn |
| [ADR-0092](./adr/ADR-0092-lax-is-the-csrf-control.md) | 2026-12-13 | Accepted | No CSRF token, and `SameSite=Lax` is the control |
| [ADR-0093](./adr/ADR-0093-a-patched-page-pins-itself.md) | 2026-12-13 | Superseded by ADR-0095 | A patched page pins itself while a selection is dragged |
| [ADR-0094](./adr/ADR-0094-channel-builds-are-not-releases.md) | 2026-12-13 | Superseded by ADR-0095 | Channel builds are not releases |
| [ADR-0095](./adr/ADR-0095-the-product-is-web-and-desktop.md) | 2026-12-13 | Accepted | The product is web and desktop |
| [ADR-0096](./adr/ADR-0096-the-app-is-named-abookado.md) | 2026-12-14 | Accepted | The app is named Abookado, in every installer and window |
| [ADR-0097](./adr/ADR-0097-the-reading-theme-owns-book-paint.md) | 2026-12-31 | Accepted | The reading theme owns book paint |
