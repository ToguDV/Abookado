# Backlog

The work that is left, in the order I would do it. `ARCHITECTURE.md` § *Known gaps* says **what** is
missing and why; this file only decides **when**, so an entry cites a gap by number instead of
restating it. `DECISIONS.md` holds the reasons behind what already shipped — nothing below is
decided yet, and an item that changes a decision carries its ADR in the same branch.

How to use it: one item, one branch, one PR (`AGENTS.md`). Take the top item unless something
breaks; the order is a judgement about return, not a promise to finish in sequence. An item is done
when its **Done when** line is green, not when the code is written. Finished items are deleted, not
ticked — git keeps the history, and a backlog that grows a graveyard stops being read.

| # | Item | Size | The one-line reason |
| --- | --- | --- | --- |
| 1 | The reader asks for `Range`, not the whole file | medium | every open pays for 89 MB today |
| 2 | Text highlights on PDF | medium | the reader promises it and then offers bookmarks |
| 3 | The smoke suite covers the sheet | small | the visual contract has no net |
| 4 | `vendor/pdfjs` in the worker precache | small | a saved PDF does not open offline |
| 5 | Annotations created offline | large | positions queue, highlights vanish |
| 6 | Genres: write them, edit them, filter by them | small | `tag.kind` reserves a column nothing fills |
| 7 | PDF metadata inside object streams | medium | a real title is reported as missing |
| 8 | The library pages, instead of one list | medium | the first thing to break at 2000 books |
| 9 | Sessions that slide, a throttle that survives a restart | small | a device left open for a week signs in again |
| 10 | Two devices offline on the same book | large | needs a design, not a patch |

Sizes are rough: **small** is one sitting and one PR, **medium** is a branch with tests and a
specimen or two, **large** is an ADR before a line of code.

---

## 1. The reader asks for `Range`, not the whole file

**Why first.** It is the only item every single use pays for. Opening Murphy essential (89.1 MB)
downloads 89.1 MB before the first page paints; the file route already answers `206`/`416` with a
content-hash `ETag` (ADR-0020), so the server side is finished and the client side is not
(ADR-0014, gap 3).

**Scope.** `pdf.js` accepts a byte-range transport, so PDF gets a range loader first: `fetchFile`
in `app/lib/reader/` grows a range-aware path for the fixed-layout open and keeps the streaming
download for everything else. An EPUB is a ZIP whose central directory is at the end, so it stays a
full download — do not pretend otherwise in the UI. Byte progress must stay honest: a range load
does not have a total until the server answers with `Content-Range`.

**Done when** an open of a 48 MB PDF issues `Range` requests in the e2e trace, the first page paints
before the file is complete, a cancelled open aborts its requests, and the offline path still reads
from IndexedDB rather than the network.

## 2. Text highlights on PDF

**Why now.** The reader is sold as one surface for EPUB and PDF, and the one thing PDF cannot do is
the thing readers do most. `overlayer.js` already draws every kind (ADR-0024); what is missing is a
range CFI from the PDF text layer and a decision about rects that cross a page boundary.

**Scope.** Selection on the PDF text layer produces `{ cfi, excerpt }` with the same shape `annot`
already stores; `ReaderScreen` offers *highlight* and *note* where it currently offers a bookmark
(`bookmarkOnCurrentPage` is the gate). Storage and routes need nothing new. The open question is
identity: a range CFI inside a fixed-layout page is positional, and re-opening at a different zoom
must not lose the paint.

**Done when** a highlight drawn on a fixture PDF survives close, reload and a zoom change, appears
in `AnnotationsPanel`, deletes cleanly, and ADR-0024 is amended rather than contradicted.

## 3. The smoke suite covers the sheet

**Why here.** Cheap, and it should land before more of `src/` moves. `e2e/app.spec.ts` is five tests
against `/` only: one viewport, light theme, no golden images, and `/components` is not visited at
all (ADR-0030, gap 4). Every future visual change is currently reviewed by eye alone.

**Scope.** A second spec that opens `/components`, asserts every section in `App.tsx`'s `sections`
array renders its specimens, walks one overlay with the keyboard (`Esc`, focus restore, trap), and
toggles dark to assert the theme variables actually swap. No golden images yet — they come after the
suite is stable, not before.

**Done when** CI runs it as part of `smoke`, a specimen that stops rendering fails the run, and the
check is required on `main`.

## 4. `vendor/pdfjs` in the worker precache

**Why here.** Small, and it is the tail of the offline story that already shipped. `public/sw.js`
precaches a hard-coded list of the foliate modules; the 5.3 MB `vendor/pdfjs/` is not on it, so a
PDF saved for offline opens only if it was read online first (ADR-0031, gap 2).

**Scope.** Extend the precache list, or fetch the pdf.js modules at save time and keep them in the
same cache. `/api/*` stays uncached — that is not negotiable. Budget matters: 5.3 MB on a 2 GB box
is a cache decision, not a bandwidth one, and the install should not block on it.

**Done when** a fresh install, with the network killed before any online open, reads a saved PDF
from the worker cache — which is what the existing offline test already sets up.

## 5. Annotations created offline

**Why later.** It needs an identity change, not a queue. `annot.id` is server-side, so a highlight
made offline has nothing to dedupe on when the queue flushes; positions got away with it because
`progress` is one row per book (ADR-0012, ADR-0023).

**Scope.** A client-generated id (UUID) minted at creation, accepted by `POST`, with an upsert that
makes a replayed flush harmless. Then the same queue as progress: `localStorage` snapshot, flush on
`online`, permanent-vs-retryable error split. The drawer has to show a highlight that is not on the
server yet without pretending it is.

**Done when** a highlight made with the network down appears after reconnect exactly once, a
duplicated flush does not create a second row, and a failed flush keeps the annotation in the queue
with a visible state.

## 6. Genres: write them, edit them, filter by them

**Why later.** The column is already reserved and empty. `tag.kind` accepts `genre`, the import
writes only `subject` (`server/catalogue/repository.ts`), and nothing in the UI edits either
(gap 7). So a shelf can filter by subject but not by the thing a reader actually browses by.

**Scope.** A genre list in the import mapper (small, closed set, not free text), an edit surface in
`EditBookDialog` reusing the existing tag input, and a filter chip in the library bar. Keep
`subject` as the imported, free-text kind — do not collapse the two.

**Done when** a genre set by hand survives reload, a book imported with a recognisable subject gets
one, and the filter narrows the shelf.

## 7. PDF metadata inside object streams

**Why later.** It fails loudly and safely today: the file still imports, the title falls back to the
file name, `needsReview` turns on (gap 6, `server/import/pdf.ts`). Annoying, never destructive.

**Scope.** Decode `ObjStm` and re-run the `/Info` lookup, or read XMP first and treat `/Info` as the
fallback. Keep the current behaviour as the fallback path: a file that still yields nothing must
import, not throw.

**Done when** a compressed-xref fixture imports its real title and author without `needsReview`, and
the uncompressed fixture is unchanged.

## 8. The library pages, instead of one list

**Why later.** One request and client-side filtering is correct at today's ten books and wrong at
two thousand (gap 8). ADR-0019 calls the pagination endpoint "a later, measurable decision" — this
is that decision, and it needs a number to justify it, not a hunch.

**Scope.** `GET /api/books` takes `q`, `format` and a cursor; the shelf renders a page and appends.
The `Shelf` component keeps working on whatever list it is handed, so the change stays in the app
and the route. Do not build infinite scroll for its own sake — a "load more" that a keyboard can
reach is enough.

**Done when** the first request for a large library returns a bounded page, search hits the server,
and the shelf shows the same result set the client filter used to.

## 9. Sessions that slide, a throttle that survives a restart

**Why later.** Both are cheap and both are invisible until they bite: seven days of fixed TTL
(gap 5) and an in-memory throttle that resets on restart, which relaxes the limit rather than
locking anyone out — the safer failure, on purpose (ADR-0017).

**Scope.** Sliding TTL with a write budget (renew at most once a day, so a read stays a read), and a
`throttle` row or table so ten failures per IP survive a restart. Do not add a sliding renewal that
writes on every request: the design goal was one indexed read per protected request.

**Done when** a session used on day eight stays signed in, an idle one still expires, and a restart
mid-throttle keeps answering `429` with `Retry-After`.

## 10. Two devices offline on the same book

**Why last.** It is the one item that cannot be patched into the current model. The capture-time
guard orders one reader's writes (ADR-0023); two readers offline both hold a plausible capture time
and one side loses. That is a merge policy, and a merge policy is a decision before it is code.

**Scope.** Write the ADR first: last-capture-wins is defensible for a position (it is a scalar) and
not for a highlight set (it is a set, and losing one silently is worse than asking). Likely shape:
positions keep the current rule, annotations converge by id with tombstones instead of deletes.

**Done when** an ADR records the policy with its rejected alternatives, and two browsers offline on
the same book converge on one position and one annotation set after both reconnect.

---

## Not on the list, on purpose

- **Extracted covers for PDF and AZW3.** Generating the jacket client-side is the decision, not the
  compromise (ADR-0019, narrowed by ADR-0026). A PDF cover is a rendered page, which means shipping
  a renderer to the import path for a picture the client already draws.
- **Real parsing in the sheet.** Upload progress and `BookPage` are simulated on purpose (ADR-0015).
  The sheet is the visual contract; wiring a parser into `src/` is a review reject.
- **Re-vendoring `foliate-js`.** A procedure, not a feature: `public/vendor/foliate-js/VENDORED.md`
  owns it, including the two `pdf.js` patches and the precache list this backlog item 4 touches.
- **A router, a state library, a CSS-in-JS runtime.** Out of scope by `AGENTS.md`, and nothing above
  needs one.
