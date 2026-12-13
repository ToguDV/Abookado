# ADR-0063 — A swipe settles with a slide, across sections too

**Status** Accepted · 2026-12-11

**Context.** The paginator already owned a settle animation — `animate()` over 300 ms,
gated on an `animated` attribute upstream demos set — but the app never set that
attribute, so the gate was dead: a swipe's lift teleported. Measured in the smoke
harness (frame x sampled from the lift): one sample at the drag's end (−1416), the
next at the settled page (−2336), nothing between. Toolbar and keyboard turns jumped
the same way. Within a section the finger drags the page directly, so the teleport
was only ever the remainder of the turn; at a section edge it was worse, because the
snap first slid (had it animated at all) onto the blank sentinel page past the
section's last text page and then cut to the next section's first page.

**Decision.**

- **The app sets `animated` on the paginator renderer** in `applyReaderSettings`
  (the fixed-layout renderer is untouched: it has no touch handlers and no slide).
  The settle then applies in both `page-swipe` sensitivities — it is the finish of
  the gesture, not its triggering.
- **Paginator patch 5, extended (timing).** The slide's duration scales with the
  travel left instead of taking a full page-turn's 300 ms for a few pixels: 90 ms
  plus 210 ms per page of remaining distance for a default settle. A snap passes
  velocity-aware timing: a flick (≥ 0.8 px/ms at the lift — above the 0.6 px/ms steady
  synthesizes for a deliberate travel under ADR-0062, which is a commit signal, not a
  speed) eases out from the
  finger's own speed — `2 × distance / speed`, clamped to 90–320 ms, which is
  easeOutQuad's opening speed — while a slow lift, which has no speed to continue,
  accelerates gently from rest on easeInOutQuad and takes the distance-scaled
  duration. A new touch or scroll command cancels a slide still settling (a
  generation token on the paginator), so a fast second swipe takes the page from
  the first instead of fighting its animation. Under `prefers-reduced-motion` the
  slide is instant, as it already was on a hidden page.
- **Paginator patch 5, extended (section edges).** A touch snap that commits to the
  blank sentinel page past a section's edge no longer slides onto that blank and
  cuts. It loads the adjacent section, places that section's sentinel blank at
  exactly the partial travel the finger already made into the old section's blank
  (the two blanks are the same page background, so the swap is invisible), and
  slides the remainder into the first (or last) text page. One continuous turn
  across the boundary, with no blank screen in between.
- **The shell cache bumps** (`v5` → `v6`; ADR-0062 took `v5` for its retune) so the
  patched precached engine replaces the old one on the first load after a deploy.

**Consequences.**

- **Anchors stay instant.** TOC jumps, search results and selection scrolling take
  the non-`snap`, non-`smooth` path and never animated; only a swipe's settle and a
  programmatic page turn slide.
- **A programmatic turn at a section edge keeps the upstream sequence** — slide to
  the sentinel blank, then the adjacent section placed on its first page. The
  slide-through placement is a touch-snap behaviour: it needs the finger's partial
  travel to preserve, which a button press does not have (it would still work with
  a full page of travel, at the cost of a second full slide; not taken).
- **Fixed layout (PDF, AZW3, pre-paginated EPUB) is unchanged:** its renderer has
  no swipe handling at all, so there is no gesture to settle and a page swap stays
  instant. Giving it one is a separate decision, not this one.
- **Rapid programmatic turns are still dropped while one settles** (`#locked`);
  a touch during a settle cancels the slide and drags from wherever the page is.
- **The regression test samples the lift**: a flick forward and a slow snap-back
  must each pass through intermediate frame positions in steps well below the
  remaining distance (red on the old code: two samples, 920 px apart, no step
  between), and a flick at Chapter 1's last page must land on Chapter 2's first
  page — heading and counter — with the section on screen.
