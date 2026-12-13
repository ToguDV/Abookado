# ADR-0052 — A cover is stored at the size it is drawn at, not at the size it arrived

**Status** Accepted · 2026-12-06

**Context.** A reader reported that jackets in the desktop app render "raro, con píxeles como
muertos": the engraving dissolving into speckle and the title stepping into hard blocks. It was
reproduced in this repository's own Electron, and the cover is not at fault — the pipeline is.

The shelf packs covers between 138 and 166 px tall (`src/components/Shelf.tsx`), so a 2/3 jacket is
painted at most ~110 CSS px wide, ~220 device px on a 2× screen. The server served whatever the file
carried: 636×900, 1000×1238, 1326×1920, and in the worst case here a **2100×2756 PNG of 2.3 MB** —
a ~19× reduction, for every book on every render.

Handed that, Chromium on a box with no usable GPU (`app.getGPUFeatureStatus()`:
`gpu_compositing: disabled_software`, `rasterization: disabled_software`, `webgl: disabled_off`, on
NVIDIA where Mesa cannot open `dri_gbm.so`) takes its software raster path, which does not mipmap an
extreme downscale: it samples point-wise. Measured, on the same machine, the same file at 116×185:

| Variant | Painted |
| --- | --- |
| the PNG at 2100 px, Electron | point-sampled — the reported artifact |
| the PNG at 2100 px, headful Chromium | point-sampled (so it was never Electron's bug) |
| the PNG at 2100 px, headless Chromium | smooth |
| re-encoded at 640 / 1000 / 1400 px | smooth |
| `image-rendering: high-quality` at 2100 px | still point-sampled |
| `app.disableHardwareAcceleration()` | smooth |

The artifact follows the **source's pixel count**, not the displayed size: 1400 px is fine, 2100 is
not. And the jackets that "looked fine" to the reader were exactly the smaller ones.

**Decision.** The cover is capped where it is written, never where it is painted:
`server/import/cover.ts` scales any jacket whose longest edge exceeds `COVER_MAX_EDGE` (1200 px) down
to fit, flattens transparency onto white paper and encodes JPEG q88, chroma 4:4:4, after an unsharp
mask of σ 0.5. It is applied at both write paths — the import (`POST /api/books`) and the owner's own
picture (`PUT /api/books/:id/cover`) — so one rule holds for every cover the library holds. `sharp`
is the dependency: libvips, the same encoder `pdf.js` output already passes through on the client,
and the alpine image installs its musl build from the lockfile unchanged.

The three numbers were measured at 116×185 on two jackets — one text on flat colour, one watercolour
illustration — because the first pass (q82, 4:2:0, no mask) was noticeably soft:

| Encoding | Bytes (2100 px jacket) | At 116 px |
| --- | --- | --- |
| q82, 4:2:0 | 147 kB | title edges muddy — chroma subsampling greys white letters on red |
| q88, 4:4:4 | 215 kB | clean edges, still a little soft from the downscale |
| q88, 4:4:4, unsharp σ 0.5 | 233 kB | crisp title, no halo on the illustration |
| q88, 4:4:4, unsharp σ 0.7 | 266 kB | ring bites the watercolour's hairline strokes |

The cap is deliberately generous — 7× the largest draw at a device pixel ratio of two, so the shelf,
the drawer, the preview and a zoomed window all stay sharp. It exists to keep the browser out of its
worst case; 640 px (the size `app/lib/pdfCover.ts` paints a PDF's page one at) would also work and
would be visibly soft in a zoomed window.

**How it stays fixed.** A cap is a number somebody can raise, so the promise is held by tests and
not by the constant. `e2e/cover-fixtures.ts` draws twenty-four fictional jackets — 2100×2756,
4000×6000, 2500×2500, a 13:1 banner, a 1:13 strip, 1201×1801, exactly 1200×1800, 600×900, 12×12,
1×1, two PDFs whose jacket the owner uploads, two AZW3s with none — and paints every one of them
with the component that ships.

- `e2e/covers.spec.ts` does it in Chromium on the shelf at desktop 1280×900 (dpr 1 and 2) and at a
  390×844 phone (dpr 3), and in the drawer at 112×168: 72 painted jackets. Per jacket it asserts
  that the served image is never wider than **1200 px** — written as a literal, not read from the
  constant, so raising the cap is a red test instead of a silent one — that its response is under
  400 kB, and that the painted pixels stay within MAE 10 of an ideal Lanczos resample of the *bytes
  the server sent*, with no more than 8 % of channels off by 40.
- `e2e/desktop-covers.ts` runs the same matrix inside the bundled Electron app, at its 1180×794
  window and again at 420×900, which is where the compositor is software and the artifact is real:
  `gpu_compositing: disabled_software`. That is where the thresholds were measured.
- `server/cover.test.ts` holds the cheap half for every client, including one that does not exist
  yet: thirteen shapes through `fitCover`, each inside the cap, in shape, never enlarged, and still
  a decodable image.

Both layers were made to fail on purpose before being trusted. With `COVER_MAX_EDGE` raised to
4000 px, `desktop:covers` reports the real jacket at **MAE 86 with 70 % of channels off by 40**, and
`covers.spec.ts` names every jacket over the promise; with the cap at 1200 both are green, the
synthetic matrix landing at MAE 0.0–7.8 and at most 7.4 % blocked in the shell, on the jackets the
metric applies to — the worst of it a hard-edged bar chart reduced 13×, where two correct filters
place an edge a pixel apart, and a photograph is far kinder, which is the whole point of the fix.
The 13:1 banner is the one case left out: it is *enlarged* 1.5× by the box, so comparing it with any
ideal resample measures the browser's upscale filter rather than the cap, and only its envelope is
asserted.

**What the fixture deliberately does not have.** An earlier version put a 1-px stripe band on every
jacket, on the theory that a filtered downscale must average it to grey while a point sampler turns
it into blocks. It was removed: once the shelf paints it, that band *is* at Nyquist, so two correct
filters disagree by 10–17 MAE on phase alone — the same order as the damage being looked for — and
an unsharp mask on a barely-resampled file turns it into moiré on top (measured 51 stripe spread on
a 777×1333 jacket capped to 699×1200). A sub-pixel checkerboard was tried and behaved the same way.
The matrix therefore holds coarse artwork, where fidelity is a property of the pipeline, and the
fine-detail case is the real book measured above.

What none of this can do is reproduce the failure in a browser with a usable GPU: there the raw
2100 px jacket was mipmapped correctly and looked fine, which is why the report arrived as "only in
the desktop app". So the pixel half of the guarantee lives in the Electron run — a CI runner has no
GPU either — and the web half carries the envelope and the fidelity check for all three ratios.

**Consequences.**

- **The original jacket is not kept.** One cover per book, as before: no derived file, no schema
  column, no second route. Re-importing the same EPUB rewrites the same capped file, and an owner
  who wants a different picture uploads one — that path is capped too.
- **A cover already inside the cap is stored byte for byte**, which is most of them: the cap costs
  nothing in quality for a normal 1000×1238 jacket, and it is a no-op for the decoded bytes.
- **A policy change reaches the shelf already there** through
  `npm run covers:cap -- --force`, which remakes every cover rather than only the oversized ones.
  It is a generation of JPEG loss, so it is for an encoder change, not a routine.
- **Two megabytes leave the transfer.** The DDIA jacket alone went from 2.3 MB to ~120 KB, which on a
  1-core VPS serving a shelf of twenty covers is the difference between a page and a download.
- **The decoder is a boundary.** A file whose image does not decode is kept as it arrived — a
  corrupt jacket is not a reason to refuse a book, and the shelf shows what it always showed.
- **`sharp` is native, and that is a deployment fact now.** It joins `better-sqlite3` as a package
  whose prebuilt binary the image's libc selects; the deps stage already carries the toolchain, and
  `npm ci` on `node:22-alpine` installs `@img/sharp-linuxmusl-x64` from the lockfile (checked).
- **What is not fixed.** The GPU blocklist on this machine is the environment's, not the app's: with
  a real GPU the browser would have mipmapped 2100 px correctly and nobody would have seen this. The
  cap is the fix that holds either way, in the desktop shell and in a phone's browser.
