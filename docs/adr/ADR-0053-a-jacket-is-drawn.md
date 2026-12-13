# ADR-0053 — A jacket is drawn at the size it is read, and served at the size it is drawn

**Status** Accepted · 2026-12-07

**Context.** A reader reported that jackets in the app "no tienen la calidad" of the sheet. Measured
on their own screen: `xrandr` reports `HDMI-0 1920x1080+0+0` and
`org.gnome.desktop.interface text-scaling-factor` is `1.0` — a device pixel ratio of **one**. The
shelf packed covers 138–166 px tall (`src/components/Shelf.tsx`), so a 2/3 jacket was painted
**92–110 CSS px wide**, and on that screen 92–110 *device* px. The files behind them are 584–1200 px
wide (ADR-0052 caps them there). Every paint therefore asked the compositor to throw away eight to
eleven tenths of the picture.

The pipeline was not the fault, which had to be established before changing it. Painting the
library's nine real jackets in Chromium at dpr 1 and comparing each with an ideal Lanczos resample
of the same bytes (`e2e/cover-fixtures.ts`'s measurement) gives MAE 0.4–5.2 with at most 3.0 % of
channels off by 40 — the browser filtered correctly. There was simply very little jacket: a title
that occupies a twentieth of a cover's height is four pixels tall in a 110 px box.

Two things were wrong, and only one of them was visible.

1. **The box.** 110 px is a thumbnail, not a jacket: the sheet's own specimens show a cover's
   typography, and the shelf showed a colour with an implication of text on it.
2. **The bytes.** The whole stored jacket crossed the wire for every box on the page: the nine real
   jackets are **1158 kB** as stored, for a first paint that draws each of them 117–141 px wide.
   ADR-0052 already cut the worst case (2.3 MB → 120 kB); the ordinary case was still a download for
   a phone on mobile data and for a 1-core VPS.

**Decision.** Two moves, together, because each is half an answer.

**1. The shelf gives the jacket room.** `heights` goes from `[144, 160, 138, 154, 166, 142, 150,
158]` to `[184, 204, 176, 196, 212, 181, 191, 202]` — 176–212 px tall, so a 2/3 jacket is
**117–141 CSS px wide**, 28 % more than before, at every device pixel ratio. The stagger that makes
the rail read as objects is kept, the plank and the packing are untouched, and the drawer moves
112 → 128 px so a detail panel is not narrower than the shelf it opens from. The cost is density: at
1280 px of shelf the row holds eight jackets instead of ten, and a phone holds two instead of three.
A jacket is the one picture this interface draws; it is drawn to be read.

**2. The jacket is delivered at the size it is painted.** `GET /api/books/:id/cover` accepts `?w=`
with one of `COVER_WIDTHS = [128, 192, 320, 448]` (`shared/books.ts`), and answers the stored jacket
rendered at that width: Lanczos3, flattened onto paper, JPEG q88, chroma 4:4:4 — the encoder
ADR-0052 measured — by `renderCover()` in `server/import/cover.ts`. Never enlarged: a jacket
narrower than the rung asked for is returned byte for byte, and one that does not decode is not an
error (the route answers the stored file, as before). `server/catalogue/rendition.ts` memoises what
it has rendered — bounded at 128 entries, keyed by the jacket's tag *and* width, never written to
disk — and every width carries its own `ETag` (`"<hash>-cover-<version>-w192"`): the 192 px rung and
the 1200 px file are the same book and the same version, and a `304` must only ever answer for bytes
the client already holds.

The client builds the ladder into `srcSet` and the box into `sizes`: `Shelf` already computes the
width of each jacket to pack its rows, so it is the one component that can say how wide it draws;
the drawer says `128px` and the edit form `80px`. The browser then picks the rung its screen needs —
128 or 192 on a 1× display, 320 at 2×, 448 at 3× — and the furthest rung is 1.4× the box it is
painted into, so the compositor's own reduction is never more than a footnote. The sheet passes
neither prop: its jackets are SVG data URIs, which have no ladder and need none.

**What this does not claim.** A rendition does not put more detail on screen than the box can hold.
At dpr 1 the box is 117–141 device px, and an ideal resample of the stored bytes scored MAE 0.4–5.2
already; no server-side step can beat that. What the ladder buys is measured and narrower: the
paint stays faithful (MAE 3.6–9.8 on the same nine jackets, the floor being the sub-pixel placement
of a same-size image rather than a loss of detail — `measureCover` searches one device pixel), the
compositor is never handed a ratio that a software raster path can point-sample (ADR-0052), and the
wire carries a fraction of the file:

| The nine real jackets | Bytes |
| --- | --- |
| as stored (584–1200 px) | 1158 kB |
| `?w=128`, what a 1× shelf asks for | 73 kB |
| `?w=192` | 141 kB |
| `?w=320` | 313 kB |
| `?w=448` | 529 kB |

The shelf the reporter is looking at goes from ~1.2 MB of covers to ~100 kB — the 128 and 192 rungs,
mixed — which on a 1-core VPS serving the first paint of a twenty-book library is the difference
ADR-0052 was arguing about, one order of magnitude further out. The browser's own cache
(`private, max-age=86400`) is what makes it a once-per-day cost; the memo makes it once per server
restart.

**How it stays fixed.**

- `server/cover.test.ts` holds the pure half: a rendition is exactly the rung's width and keeps the
  jacket's shape; every rung renders, smallest to largest; a jacket narrower than the rung is *the
  same buffer* (proven by identity, not by size); an image that does not decode has no rendition; and
  the ladder is closed — `0`, `200`, `449`, `-192`, `1.5` are not widths.
- `server/books.test.ts` holds the route: every rung answers `image/jpeg` at its width from a PNG
  jacket, `/api/books/:id/cover` still answers the stored PNG untouched, the tags of the file and of
  each rung are all distinct, a stale tag gets `200` and only the right one gets `304`, and
  `?w=200`, `?w=449`, `?w=192.5` are `400 invalid_request`.
- `e2e/covers.spec.ts` changed where it had to. `naturalWidth` can no longer stand in for the served
  size: under `srcSet` the DOM reports the intrinsic size *density-corrected*, so a 1×1 jacket
  painted into a 122 px box reports `0` — measured — which is also what a jacket that never arrived
  reports, and that ambiguity had already broken the wait for the image to load. The suite now reads
  `currentSrc`, fetches the bytes the browser actually chose, and asserts three things instead of
  one: the stored file is inside ADR-0052's cap, the rung asked for is on the ladder and no more
  than 2× the device pixels the box paints, and the paint is faithful to *the rendition* (comparing
  a 448 px rendition with a Lanczos of the 1200 px file would measure the ladder, not the paint).
  The `load` wait is `decode()`, which answers the question `naturalWidth > 0` only pretended to.

Both layers were made to fail on purpose before being trusted: dropping `coverSrcSet` from the
shelf turns every jacket into a no-width request and `covers.spec.ts` names all of them; and with the
ladder in place, asking `?w=448` at dpr 1 trips the 2× rule on every jacket.

**Consequences.**

- **No schema, no second file, no worker change.** A rendition is a derivative of a file that stays
  on disk: it dies with the server, is never written, and `/api/*` is still never cached by the
  service worker (ADR-0031). A book deleted today leaves nothing behind.
- **A client that asks for no width gets exactly what it used to**: the stored file, its own type
  and its own tag. `e2e/covers.ts`, the desktop matrix, the PDF cover upload and any script that
  ever fetched `/api/books/:id/cover` are unaffected.
- **The ladder is a contract and lives in `shared/`**, so the server's validation, the client's
  `srcSet` and the test that fetches what the browser chose cannot drift apart. Raising it is one
  edit in one file — plus, deliberately, the ADR that promised it.
- **`sizes` is the fragile half.** `BookCover` takes the ladder and the box from its caller, so a box
  that draws a jacket without passing them gets the stored file again — the 1200 px reduction this
  ADR exists to avoid — and nothing throws. `covers.spec.ts`'s "asked for the jacket without a width"
  is what catches it, verified by removing the prop and watching all twenty-two jackets be named.
- **The drawer is 128 px, not 112**, so the detail panel and the shelf share a rung instead of
  straddling one. The edit form stays at 80 px: it is a form control, not a reading surface.
