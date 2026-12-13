# ADR-0024 — Annotation identity is positional, and the engine keeps one paint per CFI

**Status** Accepted · 2026-11-30

**Context.** ADR-0022 keyed annotations by a CFI and let the client paint them. Two
consequences only surfaced in use. The vendored `Overlayer` keeps a `Map` keyed by the raw
CFI and `add()` removes that key first, so two annotations sharing a CFI — a highlight and a
note from one selection, or one passage in two colours — share a slot, and deleting either
un-painted the other. And a bookmark stored `relocate`'s page CFI, which encodes the visible
range and therefore changes on every reflow: the toolbar compared strings, so the icon
hollowed out after A+/A− and the duplicate guard stopped matching.

**Decision.**

- **One paint per CFI is accepted, not hidden.** The newest of two annotations that share a
  CFI is the one painted: the client repaints the newest survivor after a delete, and
  `create-overlay` replays oldest-first so the newest lands in the slot last. Bookmarks are
  never painted and take no part. `draw-annotation` stays the single painter.
- **A bookmark is the page on screen, not a string.** New bookmarks store the precise page
  CFI (`relocate`'s, as before), so "go to" lands on the page. Matching resolves that CFI to
  a `Range` in the displayed section and asks whether its start point falls inside the
  visible range, half-open. That is not pedantry: the paginator derives page N's end and
  page N+1's start from one pixel coordinate and one straddling text node, so the same
  boundary point closes one page and opens the next, and an inclusive test would report the
  next page's bookmark on this one. A bookmark starting exactly at the range start is
  inside; exactly at its end is not. For fixed layout, where the CFI already is the base
  page CFI, the string is compared verbatim. One predicate decides the toolbar state, the
  add/remove decision and the duplicate guard.
- **No position, no match.** When a bookmark's CFI yields no anchor in the displayed
  section, the predicate answers false rather than falling back to "same section": a
  section-wide match is what made the toolbar claim every page of a chapter. Such a
  bookmark stays listed and deletable.
- **A CFI is resolved before the engine sees it.** `resolveNavigation` is not an oracle:
  `resolveHref` answers `null`, `resolveCFI` answers index -1 for a spine item that is gone,
  and an anchor can throw once the node path no longer exists, which
  `addAnnotation`/`deleteAnnotation` would surface as an unhandled rejection because the
  client calls them without awaiting. Resolution therefore requires a non-null result with a
  non-negative index, and every fire-and-forget paint carries its own `.catch`.
- **Clearing a note is explicit.** A note PATCH is skipped when the text is unchanged, an
  empty draft cannot be submitted, and an empty textarea only sends when the button says
  "Clear note"; a response that outlives its dialog no longer resets a newer draft.

**Consequences.**

- A highlight and a note on one passage both survive deleting the other; while both exist,
  the paint shows the newer colour.
- Bookmarking is page-precise and survives text size, line height, margins and window width,
  at the cost of resolving each bookmark's CFI on render (a string parse, no I/O). Page
  boundaries are the only fuzzy edge: a bookmark made on the last character of a page can sit
  on either side of the next page break.
- Nothing migrates: a bookmark stored under the old range CFI matches by position, so a
  reflow moves the page it points at only as far as the text moved.
- The client may no longer assume a stored CFI resolves. Progress keeps the ADR-0022 rule:
  resolve after `open`, discard on failure.

**Amended by ADR-0034.** A fixed-layout page answers `create-overlayer` and `getContents()` with an
`overlayer`, exactly like the paginator, and a re-rendered page is handed a fresh painter rather
than being asked to `redraw()` ranges that no longer exist. The one-paint-per-CFI rule, the
positional bookmark predicate and `draw-annotation` as the single painter are unchanged.
