/**
 * The cover, made small enough to be painted.
 *
 * A cover is the only image the interface draws, and it is drawn *small*: the
 * shelf packs covers between 176 and 212 px tall (`src/components/Shelf.tsx`),
 * so a 2/3 jacket is at most ~141 CSS px wide, ~424 device px on a screen with
 * a device pixel ratio of three. A file's own jacket, though, is whatever the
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
 * It is deliberately generous: 5.7× the largest draw the interface makes
 * (212 px) at a device pixel ratio of two, 2.8× at three, so the shelf, the
 * drawer, the preview and a zoomed window all stay sharp — and so the widest
 * rung of the ladder (`renderCover`, ADR-0053) is always a reduction, never an
 * interpolation. It only exists to keep the *downscale* out of the browser's
 * worst case, so being high costs a few kilobytes and being low would be
 * visible.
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
 * The jacket at one of the ladder's widths (`COVER_WIDTHS`, ADR-0053).
 *
 * The cap above keeps a stored jacket inside the range a browser can reduce; it
 * does not stop the *reduction* from happening. Handed 1200 px for a box 123
 * device px wide, the client asks its own filter to throw away nine tenths of
 * an engraving, and on a compositor without a GPU that filter can be a point
 * sample. Rendered here instead, at the size the box actually draws, the paint
 * is a copy: the same Lanczos, the same unsharp mask — but an unsharp mask of
 * σ 0.5 applied at 192 px is work done at the size the eye sees, and the title
 * of a jacket comes back (ADR-0053).
 *
 * Never enlarges: a jacket narrower than the width asked for is returned byte
 * for byte, because interpolating detail the file does not have is not a
 * rendition. `null` when the bytes do not decode — a corrupt jacket is still a
 * jacket, and the caller serves what it has (the rule `fitCover` keeps).
 */
export async function renderCover(source: Buffer, width: number): Promise<Buffer | null> {
  try {
    const image = sharp(source, { failOn: 'none' })
    const metadata = await image.metadata()
    if (!metadata.width) return null
    if (metadata.width <= width) return source

    return await image
      .resize({ width, kernel: 'lanczos3' })
      .flatten({ background: PAPER })
      .sharpen(SHARPEN)
      .jpeg({ quality: JPEG_QUALITY, mozjpeg: true, chromaSubsampling: '4:4:4' })
      .toBuffer()
  } catch {
    return null
  }
}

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
