# ADR-0036 — pdf.js is warmed when a PDF is saved, not at install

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
