# ADR-0088 — A save's answer never ends the selection the tap did not make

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
