# ADR-0029 — The browser is the sheet's shelf, in rows

**Status** Accepted · 2026-11-30 · supersedes ADR-0028, narrows ADR-0025

**Context.** ADR-0028 made the filtered list a wall of spines. Once it was on screen the trade was
visible: a 46 px spine hides the jacket the file carries, and the format badge and title were the
only thing a person could read while browsing. The list should be the shelf the app already has —
the **Continue reading** rail — but for every book: rows of jackets, each row on its own plank,
as many rows as the width needs. Same request as ADR-0028, different shape: extend `Shelf`, do not
draw a second shelf.

**Decision.**

- **`Shelf` grows `rows`.** A row holds as many covers as its width allows and the next one starts
  a new plank. The single-row rail is unchanged (`rows` off), so Continue reading keeps its
  horizontal scroller and its "Full shelf" link.
- **Rows are packed from measured width, using each cover's own width.** Cover heights stagger on
  purpose (138–166 px), and `aspect-cover` turns a height into a width, so the packer walks the
  heights instead of dividing the row evenly. A `ResizeObserver` on the shelf reports its content
  box and a resize repacks. JavaScript again rather than CSS: `flex-wrap` cannot insert a plank
  between flex lines, and a plank segment per cover breaks at the gaps.
- **`BookCover` gains an optional `style`.** The height is now a number the packer and the DOM
  share (inline `height`), not a class the packer would have to parse; `aspect-cover` keeps doing
  the arithmetic. Everything that passes `className="h-[…]"` today still works.
- **The library mounts `Shelf rows` with the real jacket and `progress`.** Search and the filters
  decide which books stand on it, a click opens the drawer, and a book with a stored position gets
  its bar — the same signal as the rail, without a bar on every unopened book (`progress > 0`).
- **ADR-0028's spine browser is reverted, not kept beside the shelf.** `SpineShelf` loses `rows`
  and `expand` and is the single-row showpiece the sheet registered; its specimen and the
  `Skeleton` `spine` shape go back with it. `BookCard` stays deleted: the browser is `Shelf`.
- **The loading state is the shelf's shape.** `SkeletonShelf` is two rows of cover shapes on
  planks, so the list does not jump when it arrives.

**Consequences.**

- A cover's title and author are on the jacket (generated or real); format, `needsReview`, size and
  dates stay in the drawer, as they did with the spines.
- A 5,000-book library renders 5,000 covers in rows. Covers are lazy images and the packing is
  O(n) per render, the same order as the grid it replaced; virtualization is a new decision if it
  ever hurts.
- Row membership changes with the window width: rows are layout, not data.
- A stagger means rows end at different points and the greedy packer leaves the leftover at the
  right of each row — an empty shelf, never stretched jackets. That is the shape of the thing, not
  an unfinished layout.
