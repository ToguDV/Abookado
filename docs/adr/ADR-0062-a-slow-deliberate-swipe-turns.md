# ADR-0062 — A slow deliberate swipe turns the page; steady keeps its selection stand-downs

**Status** Accepted · 2026-12-11

**Context.** Owner report from a phone: turning a page by swiping "cuesta deslizar" —
the gesture feels like it takes a deliberate, straight, fast push. Nothing in the
selection patches (ADR-0060, ADR-0061) is responsible: they stand down only when the
selection itself moves under the finger, or starts on a handle corner. The cost was
stacked in `steady` itself, in three places. The 24 px deciding travel was consumed
without ever being scrolled, so the page lagged the finger by the threshold for the
whole gesture. The axis lock fired on a bare majority (`across > along`), so a thumb's
natural diagonal arc — across equal to or a little more than along, at the moment the
threshold was crossed — locked the whole gesture out. And the lift zeroed any velocity
under 0.5 px/ms and then snapped by position alone, whose centre crossing needs half a
page of drag: an ordinary slow swipe of a quarter page pulled the page out under the
finger and put it back. A fourth, smaller find while retuning: `applyReaderSettings`
returned before setting `page-swipe` for fixed-layout books, so a PDF always swiped
`steady` whatever the setting said — the same dead-wire shape as ADR-0060's missing
`observedAttributes`.

**Decision.** `steady` is retuned, `sensitive` and both selection stand-downs are
unchanged:

- **8 px of deciding travel, repaid.** The gesture engages past 8 px on either axis,
  and the engaging move scrolls the accumulated travel from `touchstart`
  (`sx - x`, `sy - y`) instead of only the last segment, so the page sits under the
  finger from the first scrolled move rather than trailing it by the threshold.
- **Dominance, not majority.** The cross-axis lockout needs `across > along * 1.5`. A
  diagonal swipe engages and scrolls by its along-axis component (which is all
  `scrollBy` ever used); a handle drag's real defence is `#selectionActive()` and the
  ADR-0061 near-handle mark, with the axis lock as the third line, for a cross-axis
  gesture with no selection in play.
- **Travel is intent at any speed.** The velocity floor drops to 0.2 px/ms, and a net
  along-axis travel of 15% of the page size at lift turns the page in the travel
  direction regardless of lift speed — below that, the position snap is unchanged.
- **`page-swipe` is set for fixed-layout too**, before the zoom-only return, so the
  setting reaches PDFs. The shell cache bumps `v4` → `v5` (ADR-0061's reasoning: an
  installed PWA must meet the patched precached engine on the first load).

**Consequences.**

- **A finger error still does not turn the page.** The smoke test's 18 px slow drag now
  visibly follows the finger and snaps back on lift, counter unmoved — responsiveness
  in the drag, patience at the snap.
- **Steady vs sensitive is a narrower gap**: 8 px of slop, an axis-dominance lockout
  and intent-by-travel, against upstream's immediate first-move scrolling. They fix
  different complaints and the setting stays.
- **The smoke phases are the retune's proof**: the small drag following the finger
  without turning, a diagonal swipe (more across than along) turning, and a 240 px
  drag at 0.15 px/ms — under the old velocity floor and short of half a page —
  turning on travel alone. All three were dead or refused on ADR-0059's thresholds.
- Real-device confirmation on the POCO remains on the manual list, as with ADR-0061:
  the harness drives synthesized touches, and the phone's own feel is the owner's
  verdict to give.
