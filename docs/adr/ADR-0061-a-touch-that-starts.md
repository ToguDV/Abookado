# ADR-0061 — A touch that starts on a handle is handle work from the first move

**Status** Accepted · 2026-12-11

**Context.** The backward jump still reproduced on a real phone (POCO X3 GT, Brave, tab
and installed PWA alike) after ADR-0060, with a new observation from the device: sometimes
the selection behaves as if the following text belonged to the previous page, and on some
pages it never happens. Measured in the CDP-touch harness with the selection's first
change deliberately delayed (the lag a saturated phone adds between the browser moving
the selection and the task reaching the paginator): the page scrolled 28 px under the
finger before any `selectionchange` of the drag armed the stand-down, then froze. On the
device the lag is larger, and at the top of a page — handle at the column's left edge —
a few dozen shifted pixels put the previous column's last lines under the finger: the
browser resolves the handle against the shifted layout and the selection extends into
the previous page's text. Page-dependent because it needs the anchor near a column start
and a rightward component early in the drag; a purely downward drag was already
axis-locked in steady mode.

**Decision.** A touch that starts within 48 px of a live selection's handle corners (the
first rect's top-left, the last rect's bottom-right) is marked as selection work at
`touchstart`, before any move: no scroll and no snap from the first move, selectionchange
or not. The ADR-0060 snapshot compare still covers drags that start away from a handle
(the selection moving mid-touch), and swipes from the selection the engine keeps live
after opening are untouched unless they start on a handle corner. The shell cache bumps
again (`v3` → `v4`) so the patched precached engine replaces the old one on first load.

**Consequences.**

- **A swipe that starts within 48 px of a handle corner does not turn the page that
  touch.** Rare in practice (handle corners sit at the selection's extremes; a tap first
  collapses or moves the selection), and cheaper than scrolling under a drag.
- **The PWA-vs-tab difference is the service worker, not the code path:** both run the
  same engine, but an installed client serves the precached shell stale-while-revalidate
  — with the version bump it converges on the first load after a deploy instead of the
  second. A server that has not been redeployed serves the old build to both.
- **The regression test now has a third phase**: moves before the drag's first
  `selectionchange` must not scroll the page at all (frame position asserted per move).
  It was red on ADR-0060's code at 14 px by the second move.
- Real-device confirmation on the POCO remains on the manual list: no harness here can
  drag a native handle, and MIUI's edge gestures can also cancel touches that start at
  the very screen edge (seen as `pointercancel` in the harness log) — a separate check
  from this fix.
