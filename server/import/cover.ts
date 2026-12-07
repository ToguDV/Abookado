/**
 * The cover, made small enough to be painted.
 *
 * A cover is the only image the interface draws, and it is drawn *small*: the
 * shelf packs covers between 138 and 166 px tall (`src/components/Shelf.tsx`),
 * so a 2/3 jacket is at most ~110 CSS px wide, ~220 device px on a screen with
 * a device pixel ratio of two. A file's own jacket, though, is whatever the
 * publisher put in the EPUB — 1000×1238, 1326×1920, and in the worst case seen
 * here a 2100×2756 PNG of 2.3 MB.
 *
 * Handing that to the browser is not merely wasteful, it renders *wrong*. On a
 * machine where Chromium has no usable GPU (`gpu_compositing:
 * disabled_software` on Linux without a working driver), the software raster
 * path does not mipmap an extreme downscale: it samples it point-wise. The
 * sheet's engraving dissolves into speckle and the jacket's title steps into
 * hard blocks — the "dead pixels" a reader reports as a bad cover (ADR-0052).
 * The same bytes render correctly at 1400 px wide and badly at 2100, because
 * the artifact follows the source's pixel count, not the cover.
 *
 * So the file's jacket is capped at write time instead of at paint time: the
 * library keeps one cover per book, and it is a cover the interface can draw.
 * Covers already inside the cap are stored byte for byte — most of them, since
 * the cap sits far above anything a jacket needs.
 */
import sharp from 'sharp'
import type { CoverImage } from './types.ts'

/**
 * The longest edge a stored cover keeps, in pixels.
 *
 * It is deliberately generous: 7× the largest draw the interface makes
 * (~166 px) at a device pixel ratio of two, so the shelf, the drawer, the
 * preview and a zoomed window all stay sharp. It only exists to keep the
 * *downscale* out of the browser's worst case, so being high costs a few
 * kilobytes and being low would be visible.
 */
export const COVER_MAX_EDGE = 1200

/** JPEG quality for a cover that had to be re-encoded. Text on a jacket wants it high. */
const JPEG_QUALITY = 88

/**
 * The unsharp mask that gives back what the downscale takes.
 *
 * A ~10× reduction softens a title; σ 0.5 restores its edge at the size the
 * shelf draws it, without the ringing 0.7 and up leave on a watercolour or on
 * hairline rules. Measured on two jackets — text-heavy and illustrated — before
 * it was chosen (ADR-0052).
 */
const SHARPEN = { sigma: 0.5 }

/** The paper a jacket with transparency is flattened onto: covers are printed. */
const PAPER = { r: 255, g: 255, b: 255 }

/**
 * The cover as it should be stored: the same bytes when it is already small
 * enough, otherwise a JPEG scaled to fit `COVER_MAX_EDGE`.
 *
 * `force` re-encodes even a cover inside the cap — the pass for a library capped
 * under an older setting — at the cost of one generation of JPEG loss.
 *
 * Never throws. An image the library cannot decode is not an image the
 * import should fail over — the bytes are kept exactly as they arrived, which
 * is what the shelf would have shown anyway.
 */
export async function fitCover(
  cover: CoverImage,
  options: { force?: boolean } = {},
): Promise<CoverImage> {
  let width: number | undefined
  let height: number | undefined

  try {
    const metadata = await sharp(cover.data, { failOn: 'none' }).metadata()
    width = metadata.width
    height = metadata.height
  } catch {
    return cover
  }

  /* unmeasurable, or already inside the cap: not ours to rewrite */
  if (!width || !height) return cover
  if (!options.force && Math.max(width, height) <= COVER_MAX_EDGE) return cover

  try {
    const data = await sharp(cover.data, { failOn: 'none' })
      /* honour the EXIF orientation of a phone photo before dropping the EXIF */
      .rotate()
      .resize({
        width: COVER_MAX_EDGE,
        height: COVER_MAX_EDGE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .flatten({ background: PAPER })
      .sharpen(SHARPEN)
      .jpeg({ quality: JPEG_QUALITY, mozjpeg: true, chromaSubsampling: '4:4:4' })
      .toBuffer()

    return { data, mime: 'image/jpeg', extension: 'jpg' }
  } catch {
    /* a decoder that refuses the file leaves the import with what it had */
    return cover
  }
}
