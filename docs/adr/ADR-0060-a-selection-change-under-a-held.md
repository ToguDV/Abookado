# ADR-0060 — A selection change under a held finger never turns the page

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
