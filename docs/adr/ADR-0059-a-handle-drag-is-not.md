# ADR-0059 — A handle drag is not a page swipe, and the swipe waits its turn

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
