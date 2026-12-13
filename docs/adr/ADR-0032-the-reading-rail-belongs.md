# ADR-0032 — The reading rail belongs to the jacket, and reads over it

**Status** Accepted · 2026-12-02

**Context.** Two reports, one cause. The shelf's progress rail was drawn inside `CoverArt` —
a `3px` strip at the jacket's bottom edge, `bg-black/15` trough, `bg-cover-paper/90` fill — and
`BookCover` painted the book's own cover image *after* it, `absolute inset-0`. So

1. a pale jacket lost the rail almost entirely: a 90%-opaque paper fill over a light cover is
   white on white, and a 15% black trough is the palest grey on the palest surface; and
2. any book with a real jacket showed **no rail at all** — the image covered it. That is every
   imported EPUB (its cover is extracted at import) and no PDF from the fixtures, which is why it
   read as "EPUBs have no progress bar". Progress itself is format-agnostic: the list joins
   `progress` by book id (`server/catalogue/repository.ts`), the same for EPUB, PDF and AZW3.

**Decision.**

- **The rail moves to `BookCover`, painted last.** `CoverArt` is art; the reading state is the
  jacket's, and the component that stacks the jacket image is the one that knows the order. The
  `progress` prop leaves `CoverArt`, so there is one place that can put a bar on a cover.
- **The pair of colours comes from the "objects" tokens, not the theme.** The trough is
  `bg-scrim/55` (the ink scrim), the fill `bg-cover-paper` (the same paper the sheet's generated
  jackets use). The two are fixed in both themes, like the cover they sit on, and their contrast
  is internal to the bar: a pale cover gets a dark trough, a dark cover a paper sliver. Neither
  depends on the jacket's own luminance, which no static pair can match.
- **A pill, inset, with a hairline ring.** `h-1` (4 px) rather than 3, `inset-x-1.5 bottom-1.5`,
  `rounded-full`, `ring-1 ring-scrim/40`. A full-width strip flush to the edge has no silhouette
  of its own; the ring keeps the pill visible on a white jacket and the paper fill on a black one,
  which is the one case (`progress = 1` over a pale cover) where the trough is gone.
- **The lettering reserves the band.** The jacket's type block ran to 9% of the cover's width from
  the bottom — 8.6 px on a shelf cover, less than the 10 px the pill occupies — and the first
  measurement had the rail cutting through the format line (`EPUB`). `CoverArt` sets
  `p-[9%] pb-[14%]`, one value for every jacket, so covers with and without progress keep the same
  title position and the rail always has its own footer.
- **The sheet shows the case that failed.** `CoverSpecimen` renders the rail over a generated
  jacket, over a pale stand-in jacket and over a mid-tone one; the shelf specimen keeps a jacket
  image plus progress on the second book.

**Consequences.**

- Every cover with progress shows it, and the fill reads at 2% as well as at 98%: the trough is
  what carries the reading of "how much is left".
- The rail is taller on the smallest cover in the app (`ContinueReadingCard`, 74 px, where the
  lettering has already stepped aside), and the jacket's title block sits ~5% of the width higher
  on every cover. That is the visible cost of the reserved band, accepted for one position.
- The format line and the rail no longer share pixels: measured on a 96 × 144 px cover, the rail
  occupies 10 px from the bottom edge and the lettering ends at 13.4 px.
- `aria-hidden` stays: the rail is a second rendering of a number that both neighbours already
  state (`ContinueReadingCard` prints the percentage, the drawer prints the position). A
  `role="progressbar"` inside the cover's button would announce it twice.
- Nothing stored moved: this is a `BookCover` change. The progress values, the list response and
  the extracted jackets are untouched, so no re-import and no migration.
