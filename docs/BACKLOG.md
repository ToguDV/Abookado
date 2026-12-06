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
| 5 | Scope the worker's navigation cache to `/` (gap 5) | small | Opening the sheet once leaves the installed app showing the sheet when it is offline — one condition in `public/sw.js`, no ADR |
| 6 | Harden the touch palette against the engine's relocate and its own focus (gap 6) | medium | The palette can be torn down when the finger lifts on WebKit, a pending read can reopen it after a page turn, and Escape exits the reader instead of closing it |
| 7 | Scale the palette's anchor on a zoomed fixed-layout EPUB (gap 7) | small | The range rect is unscaled; a pre-paginated EPUB at 50–200% draws the palette a zoom factor away from the selection |
| 8 | Give the shell a failure page for an origin it has never cached (gap 8) | small | A first run against a dead address, or a refused certificate, leaves Chromium's error page: the failed load is logged and nothing is drawn from it, so only the menu gets you out |
| 9 | Bundle the desktop shell for macOS and Windows (gap 9) | medium | The window exists and is verified on Linux; the other two platforms are two `electron-builder` targets, their icon sets and a CI matrix away, and the shell's own process is portable |

The four items that were here before — the paged shelf, the sliding session, the two-device merge and
the compressed PDF metadata — shipped in #33–#36. Git keeps the history, and a short list is a state
worth being able to read. The first one above arrived with the review of ADR-0049; the next two came
with the review of the touch-selection fix (#46), and the last two with ADR-0050 — a gap in the
window's failure path, and a platform. Both of those survive the runtime swap: Electron reports a
failed load where wry reported nothing, and that report is a log line, not a page (ADR-0051).

Sizes are rough: **small** is one sitting and one PR, **medium** is a branch with tests and a
specimen or two, **large** is an ADR before a line of code.


---

## Not on the list, on purpose

- **Extracted covers for AZW3.** Generating the jacket client-side is the decision, not the
  compromise (ADR-0019, narrowed by ADR-0026). A PDF's cover is its first page and is painted in the
  client now (ADR-0045); an AZW3's is an image index inside an EXTH record, which is a MOBI reader's
  job rather than a renderer's, and the owner can put their own image on the book in one action
  (ADR-0044).
- **Real parsing in the sheet.** Upload progress and `BookPage` are simulated on purpose (ADR-0015).
  The sheet is the visual contract; wiring a parser into `src/` is a review reject.
- **Re-vendoring `foliate-js`.** A procedure, not a feature: `public/vendor/foliate-js/VENDORED.md`
  owns it, including the two `pdf.js` patches and the two precache lists in `public/sw.js`.
- **Golden images for the sheet.** The new spec asserts structure, the keyboard and the theme
  swap; a pixel baseline is still a separate decision (ADR-0035).
- **A router, a state library, a CSS-in-JS runtime.** Out of scope by `AGENTS.md`, and nothing above
  needs one.
