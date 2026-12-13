# ADR-0028 — The browser is the spine shelf, in rows

**Status** Superseded by ADR-0029 · 2026-11-30

**Context.** ADR-0025 kept the library as a grid of jackets and left `Shelf` for the rail; ADR-0026
mounted the rail. The list that survives search and filters still rendered `BookCard`s, so the
screen showed the sheet's jackets rather than the sheet's identity — the spines on a plank. The
request was to make the filtered list a shelf *through* `SpineShelf`, not beside it: several rows,
each on its own plank, responsive.

**Decision.**

- **`SpineShelf` grows rows, it is not forked.** `rows` packs the books into as many rows as the
  measured width holds and draws a plank under each one; `expand` (default `true`, the sheet's
  showpiece) turns the chosen spine into its cover. A consumer that wants one click per book
  passes `expand={false}`. The single-row form and its horizontal scroll are unchanged.
- **Rows are packed in JavaScript, from measured width.** CSS `flex-wrap` cannot insert a plank
  between flex lines, and a plank segment per spine breaks at every gap; so a `ResizeObserver` on
  the shelf reports its content box and `packRows` greedily fills each row. The spine width, the
  expanded width and the gap are the same three numbers the spines render with — the packer cannot
  measure one width and the DOM draw another.
- **The library mounts `rows expand={false}`.** Browsing costs one click, not two: the spine opens
  the book's drawer, which carries the jacket, the metadata, edit and delete. The showpiece flow
  (select, then open) stays for the sheet.
- **`BookCard` is deleted, not kept beside it.** The drawer is the only detail surface; a second
  layout nobody mounts is the smell ADR-0025 named. `Skeleton` gains a `spine` variant so the
  loading state has the shelf's shape instead of a grid's.
- **The jacket stays in the rail and the drawer.** A 46 px spine has no room for a cover; the
  continue-reading rail still paints the extracted EPUB cover, so ADR-0019/0026 lose nothing.

**Consequences.**

- Every spine is a button in a `<ul>`; a 5,000-book library renders 5,000 of them and packs in
  O(n) per render. That is the same order as the grid it replaced, so nothing regresses — but if
  it ever hurts, virtualization is a new decision, not a tweak.
- Row membership changes with the window width: rows are layout, not data, so nothing is stored.
- The spine prints the format; `needsReview` is only visible in the drawer, so the "Unclassified"
  chip disappears from the browser. The filter still isolates those books, and the drawer still
  says so; a per-spine marker is unproven at 46 px and was not added.
- The spill at the end of a row is empty shelf, not stretched books: a row is packed, never
  justified. That is what keeps a 46 px spine a spine.
