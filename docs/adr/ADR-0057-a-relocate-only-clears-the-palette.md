# ADR-0057 — A relocate only clears the palette when the page actually changed

**Status** Accepted · 2026-12-10

**Context.** The reader cleared the selection palette on every engine `relocate`, and read pending
touch selections unguarded. The vendored paginator also answers `touchend` (it schedules `snap()` in
a `requestAnimationFrame`, which emits a relocate): Chromium ran that frame before the reader's
10 ms read, so the palette survived; WebKit could run the read first, and the snap tore the palette
down as the finger lifted — 5 of 20 touch lifts against 20 of 20 the other way in a harness that
measured the two callbacks. The same unguarded read outlived a real page turn and reopened the
palette with the previous page's CFI, a colour tapped inside the 250 ms `selectionchange` debounce
saved the range from before the last handle move, and Escape in the frame closed the reader over an
unfocused palette. The smoke test dispatched `pointerdown` and `selectionchange` but never
`touchstart`/`touchend`, so none of it could fail red (ex-gap 6).

**Decision.** A page is identified by section plus the CFI of the range the relocate reports — the
visible range's start, which a snap back to the same page reproduces exactly and a real turn never
does. Only a relocate whose identity changed bumps a generation counter, clears the palette and
invalidates the registered live reader; every scheduled read (mouse, touchend, the debounce)
captures the generation at scheduling and aborts if it moved, or if its document's frame left the
page. Palette actions flush a synchronous live read of the document the palette was opened from —
dropping the pending debounce — and save that range; the captured one stands only when the document
holds no live range. Escape in the frame closes an open palette first and leaves the reader only
when none is open; the mouse path still takes focus, the touch path still does not.

**Consequences.**

- **Both orderings of touchend now work**: the snap relocate is a no-op for the palette whether it
  lands before the 10 ms read or after it, and a snap that really turns the page still clears and
  aborts, because its CFI moved.
- **A reflow is a page change.** Settings or a resize that repaginates moves the visible range's
  CFI, so an open palette closes and pending reads abort rather than saving against coordinates
  the layout no longer has. The fraction is deliberately not part of the identity: a changed page
  count moves it while the page on screen stays put.
- **Progress writes are unchanged**: every relocate still records the position, same-page snaps
  included; only the palette and the pending reads listen to the identity.
- **The smoke suite drives the real gesture** — `touchstart`, the selection, `touchend` — then a
  synthesized same-page relocate, an in-frame Escape, a pending read across a real turn, a stale
  colour tap saved live, and the focus rule in both directions (touch: focus never enters the
  palette; mouse: it lands on its first button).
