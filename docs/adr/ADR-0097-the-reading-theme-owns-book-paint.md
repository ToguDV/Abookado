# ADR-0097 — The reading theme owns book paint

**Status** Accepted · 2026-12-31 · extends the styling surface of ADR-0007, no earlier decision
reversed

**Context.** In *Los Hermanos Karamazov* (an EPUB converted by Calibre), the night theme's page was
dark but every chapter heading still sat in a pale box — `LIBRO I`, `CAPÍTULO I`, the subtitle lines
— with the theme's pale ink over it, barely readable. The book's `stylesheet.css` assigns
`background-color` to those headings (`#E7E7E7`, `#EEE`, `#F1F1F1`, `#F4F4F4`) and lets their colour
inherit from `body`; the reader's after sheet painted only `html` and `body` and set rhythm on
`p, li, blockquote, dd, dt, figcaption`, so the body's night ink flowed into the publisher's light
boxes. Nothing was wrong with the EPUB as an EPUB — it is the normal shape of a Calibre conversion —
and every book with publisher fills or explicit dark ink would hit the same wall.

**Decision.**

- **The after sheet owns the paint of the whole document, not only `html` and `body`.** Every
  descendant of `body` (and its `::before`/`::after` pseudo-elements) gets
  `background-color: transparent !important` and `color: inherit !important`: publisher fills go
  away, text takes the theme's ink, and links get the accent from a rule of higher specificity.
- **The overrides outrank publisher `!important` rules** by carrying the specificity of three ids
  through an absent-id sentinel in `:not()`, so `.calibre7 { background-color: #E7E7E7 !important }`
  cannot win either. This is still a stylesheet in the engine's designed slot
  (`renderer.setStyles([before, after])`), not DOM mutation.
- **Typography, borders and images stay the publisher's.** The reset is paint (`background-color`,
  `color`), not `all` or `background`: a drop cap, a rule, bold italic, an `<img>` or a CSS
  background illustration survives; only the colour of the reading surface is fixed.
- **PDF and fixed-layout EPUB are untouched.** They are canvases: only zoom applies, and the after
  sheet never ran there.

**Consequences.**

- A theme switch repaints every element of the current section at once, because the after sheet is
  re-applied by the engine on each section and on each settings change; there is no per-element
  bookkeeping.
- A publisher's deliberate coloured text (a red chapter number, a tinted pull quote) flattens to
  theme ink, and a boxed note loses its fill; shape, spacing, weight and borders remain. That is the
  trade the theme asks for: legibility across every theme beats a book's palette in one.
- `e2e/app.spec.ts` proves it with a fixture that boxes a heading in an `!important` pale fill, inks
  a subtitle inline and colours a link with `!important`: in night theme the page and all text take
  the night tokens, the link the night accent, and a `1px` publisher border still paints. The
  fixture is `buildReadableEpub({ publisherPaint: true })`.
- A publisher background image that is itself a light texture is not flattened: the rule resets
  `background-color` only so decorative images and covers built from CSS backgrounds keep working.
  If such a book turns up, widening the reset to `background-image` is its own decision.
