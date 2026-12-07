/**
 * The cover matrix and the measurement that goes with it (ADR-0052).
 *
 * A jacket is drawn at 117–141 CSS px wide on the shelf (ADR-0053). What the
 * *file* carries is whatever a publisher put in the EPUB, and that range is not
 * a detail: a 2100×2756 PNG handed to a browser whose compositor is running in
 * software is point-sampled into speckle, while the same picture at 1200 px is
 * filtered smoothly. So the pipeline is tested against a spread of shapes rather
 * than one realistic book —
 * twenty-four fictional jackets, from 1×1 to 4000×6000, from 13:1 banners to
 * 1:13 strips.
 *
 * "Rendered well" is a number here, not an opinion: the painted pixels are
 * compared against what an ideal resampler (Lanczos, same crop) would have made
 * of the *bytes the server sent*, so the assertion is about the pipeline and
 * not about how much detail a 1×1 cover ever had. That comparison is what
 * caught the real jacket: the raw 2100 px cover of a real book scored MAE 21.3
 * with 21.8 % of its channels off by 40 in the shell, and the same cover capped
 * at 1200 px scored 1.4 / 0.8 %.
 *
 * An earlier version of this file put a 1-px stripe band on every jacket, on the
 * theory that a filtered downscale must average it to grey. It was removed: the
 * band is at Nyquist for any jacket the cap does not touch, the software
 * compositor and Lanczos then disagree stripe by stripe, and an unsharp mask on
 * a barely-resampled file turns it into moiré. It measured phase, not quality.
 */
import sharp from 'sharp'
import type { APIRequestContext, Locator } from '@playwright/test'
import { COVER_WIDTHS } from '../shared/books.ts'
import { COVER_MAX_EDGE } from '../server/import/cover.ts'
import { buildAzw3, buildEpub, buildPdf } from '../server/test/fixtures.ts'

/** Where the jacket comes from: the file, the owner's upload, or nowhere. */
export type CoverSource = 'file' | 'owner' | 'none'

export type CoverCase = {
  /** stable key: names the title, the fixture and the failure message */
  key: string
  width: number
  height: number
  format: 'epub' | 'pdf' | 'azw3'
  via: CoverSource
}

/**
 * Twenty-four jackets, the shapes a real library is made of and the ones it is
 * not. The two extreme corners matter most: the largest file the pipeline
 * accepts (4000×6000) and the smallest a jacket can be (1×1).
 */
export const COVER_CASES: readonly CoverCase[] = [
  { key: 'huge-portrait', width: 2100, height: 2756, format: 'epub', via: 'file' },
  { key: 'huge-4k', width: 4000, height: 6000, format: 'epub', via: 'file' },
  { key: 'huge-square', width: 2500, height: 2500, format: 'epub', via: 'file' },
  { key: 'huge-landscape', width: 3000, height: 1500, format: 'epub', via: 'file' },
  { key: 'huge-tall', width: 1500, height: 3000, format: 'epub', via: 'file' },
  { key: 'banner', width: 4000, height: 300, format: 'epub', via: 'file' },
  { key: 'strip', width: 200, height: 4000, format: 'epub', via: 'file' },
  { key: 'over-cap', width: 1300, height: 1950, format: 'epub', via: 'file' },
  { key: 'just-over', width: 1201, height: 1801, format: 'epub', via: 'file' },
  { key: 'at-cap', width: 1200, height: 1800, format: 'epub', via: 'file' },
  { key: 'near-cap', width: 1199, height: 1799, format: 'epub', via: 'file' },
  { key: 'normal-portrait', width: 1000, height: 1500, format: 'epub', via: 'file' },
  { key: 'normal-sixhundred', width: 600, height: 900, format: 'epub', via: 'file' },
  { key: 'normal-800', width: 800, height: 1200, format: 'epub', via: 'file' },
  { key: 'normal-512', width: 512, height: 768, format: 'epub', via: 'file' },
  { key: 'square-small', width: 400, height: 400, format: 'epub', via: 'file' },
  { key: 'odd-tall', width: 777, height: 1333, format: 'epub', via: 'file' },
  { key: 'odd-wide', width: 1333, height: 777, format: 'epub', via: 'file' },
  { key: 'tiny-square', width: 12, height: 12, format: 'epub', via: 'file' },
  { key: 'tiny-single', width: 1, height: 1, format: 'epub', via: 'file' },
  /* a PDF carries no jacket: page one is painted in the client, and the owner
     path takes an image of any size (ADR-0044, ADR-0045) */
  { key: 'pdf-owner-huge', width: 3000, height: 4500, format: 'pdf', via: 'owner' },
  { key: 'pdf-owner-wide', width: 2400, height: 900, format: 'pdf', via: 'owner' },
  /* an AZW3 has no cover at all: the shelf draws the generated jacket */
  { key: 'azw3-no-cover', width: 0, height: 0, format: 'azw3', via: 'none' },
  { key: 'azw3-no-cover-b', width: 0, height: 0, format: 'azw3', via: 'none' },
] as const

/** The name a case goes by, on the shelf and in a failure message. */
export function titleOf(item: CoverCase): string {
  return `Cover ${item.key}`
}

/**
 * The jacket, drawn as SVG so a 4000×6000 sheet costs a few instructions
 * instead of a 72 MB buffer.
 *
 * White bars on a red field: hard edges that step into blocks when a reduction
 * is point-sampled, and that a filtered reduction places smoothly.
 *
 * Flat artwork is deliberately all it has. A fine texture — a 1-px stripe band,
 * a sub-pixel checkerboard, both tried — is *itself* at Nyquist once the shelf
 * paints it, and then two correct filters disagree by 10–17 MAE on phase alone,
 * which is the same order as the damage being looked for. What a fine-detail
 * jacket (an engraving) does under a point sampler is measured in ADR-0052 on
 * the real book; what this matrix holds is the rest of the range, and the
 * envelope assertion holds the cap for every one of them.
 */
function svgJacket(item: CoverCase): string {
  const { width, height } = item
  const bar = (top: number, heightOfBar: number): string =>
    `<rect x="${Math.round(width * 0.08)}" y="${Math.round(height * top)}" width="${Math.round(
      width * 0.84,
    )}" height="${Math.round(height * heightOfBar)}" fill="#fafafa"/>`

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="#b22b33"/>
  ${bar(0.06, 0.07)}
  ${bar(0.17, 0.05)}
  ${bar(0.26, 0.12)}
  ${bar(0.62, 0.03)}
  ${bar(0.71, 0.09)}
</svg>`
}

/** The jacket's bytes, as a file carries them (PNG: lossless, so the reference is the file). */
export async function jacket(item: CoverCase): Promise<Buffer> {
  if (item.via === 'none') throw new Error(`${item.key} has no jacket by design`)
  return sharp(Buffer.from(svgJacket(item))).png().toBuffer()
}

/** The book file an import posts: the jacket rides inside it when it belongs there. */
export function bookBytes(item: CoverCase, image: Buffer | null): Buffer {
  const title = titleOf(item)
  if (item.format === 'epub') {
    return buildEpub({ title, coverData: image ?? undefined, coverFile: 'images/cover.png' })
  }
  if (item.format === 'pdf') return buildPdf({ title })
  return buildAzw3({ title })
}

/** What the matrix produced: the id the shelf will show it under. */
export type Seeded = { item: CoverCase; title: string; id: number }

/**
 * Seeds the matrix through the real API, the way the app does: one import per
 * book, then the owner's image for the cases that come that way. A failed
 * import says which case it was — a matrix that silently skips one case tests
 * nothing about it.
 */
export async function seedCovers(
  request: APIRequestContext,
  cases: readonly CoverCase[] = COVER_CASES,
): Promise<Seeded[]> {
  const seeded: Seeded[] = []

  for (const item of cases) {
    const image = item.via === 'none' ? null : await jacket(item)
    const title = titleOf(item)
    const response = await request.post('/api/books', {
      multipart: {
        file: {
          name: `${item.key}.${item.format}`,
          mimeType: item.format === 'epub' ? 'application/epub+zip' : 'application/pdf',
          buffer: bookBytes(item, item.via === 'file' ? image : null),
        },
      },
    })
    if (!response.ok()) {
      throw new Error(`${item.key}: the import answered ${response.status()} ${await response.text()}`)
    }
    const body = (await response.json()) as { book: { id: number } }
    seeded.push({ item, title, id: body.book.id })

    if (item.via === 'owner' && image) {
      const upload = await request.put(`/api/books/${body.book.id}/cover`, {
        multipart: { cover: { name: 'cover.png', mimeType: 'image/png', buffer: image } },
      })
      if (!upload.ok()) {
        throw new Error(`${item.key}: the cover upload answered ${upload.status()}`)
      }
    }
  }

  return seeded
}

/** Removes what the matrix imported, so the suite leaves the library as it found it. */
export async function removeCovers(request: APIRequestContext, seeded: Seeded[]): Promise<void> {
  for (const entry of seeded) {
    await request.delete(`/api/books/${entry.id}`).catch(() => undefined)
  }
}

/** The bytes on disk for a book's jacket: the file every rendition is made from. */
export async function storedCover(request: APIRequestContext, id: number): Promise<Buffer> {
  const response = await request.get(`/api/books/${id}/cover`)
  if (!response.ok()) throw new Error(`cover ${id}: ${response.status()}`)
  return Buffer.from(await response.body())
}

/**
 * The bytes the browser actually asked for, and the width it asked for them at.
 *
 * `srcSet` means the `<img>` on screen is one rung of a ladder (ADR-0053), and
 * `naturalWidth` cannot tell the server's answer apart from a CSS box: the DOM
 * reports it density-corrected, so a 448 px rendition painted at 141 CSS px
 * reports 141. The URL in `currentSrc` is the only place the chosen rung is
 * written down, so that is what gets fetched and measured.
 */
export async function servedCover(
  request: APIRequestContext,
  jacket: Locator,
): Promise<{ url: string; bytes: Buffer }> {
  const url = await jacket.evaluate((element) => (element as HTMLImageElement).currentSrc)
  if (!url) throw new Error('the jacket has no src')
  const response = await request.get(url)
  if (!response.ok()) throw new Error(`cover ${url}: ${response.status()}`)
  return { url, bytes: Buffer.from(await response.body()) }
}

/** The rung a rendition was asked at, read off the URL the browser chose. */
export function requestedWidth(url: string): number | null {
  const width = new URL(url).searchParams.get('w')
  if (width === null) return null
  const parsed = Number(width)
  return Number.isInteger(parsed) ? parsed : null
}

/** Whether the URL is one the ladder defines (ADR-0053). */
export function onLadder(width: number): boolean {
  return (COVER_WIDTHS as readonly number[]).includes(width)
}

/** The width and height of an image's bytes, as a browser would decode them. */
export async function pixelsOf(bytes: Buffer): Promise<{ width: number; height: number }> {
  const metadata = await sharp(bytes).metadata()
  return { width: metadata.width ?? 0, height: metadata.height ?? 0 }
}

/**
 * The line a passing cover must stay on the right side of.
 *
 * Calibrated on this repository's own Electron, which runs with
 * `gpu_compositing: disabled_software` (ADR-0052), at the shelf's then ~92×138 px:
 *
 * | What was painted | MAE | channels off by >40 |
 * | --- | --- | --- |
 * | a real jacket served raw at 2100 px | 21.3 | 21.8 % |
 * | the same jacket capped at 1200 px | 1.4 | 0.8 % |
 * | the twenty-two synthetic jackets, capped | 0.0–7.2 | 0.0–5.6 % |
 *
 * The synthetic worst case is a hard-edged bar chart reduced 13×, where any two
 * filters place an edge a pixel apart; a photograph is far kinder. The limits
 * sit between the two worlds with room on both sides, and the failure they are
 * looking for is an order of magnitude further out.
 */
export const COVER_LIMITS = {
  /** mean absolute difference per channel, 0–255 */
  mae: 10,
  /** share of channels off by more than 40, in percent */
  blocked: 8,
} as const

/** A jacket bigger than this on disk means the pipeline stopped capping. */
export function envelopeViolation(width: number, height: number): string | null {
  if (Math.max(width, height) <= COVER_MAX_EDGE) return null
  return `stored ${width}×${height}, over the ${COVER_MAX_EDGE} px cap`
}

export type Quality = {
  mae: number
  blocked: number
  /** channels actually compared, so a 6 px box cannot pass by being empty */
  samples: number
  /** device pixels the box paints per source pixel: below 1 the jacket is reduced, above 1 it is enlarged */
  scale: number
}

/**
 * Compares what the browser painted with what an ideal resampler would have
 * painted from the same bytes, in the same box.
 *
 * `object-fit: cover` scales by the larger ratio and crops the centre, so the
 * reference does exactly that: extract the centre of the source in source
 * pixels, then Lanczos to the size the screenshot is.
 */
export async function measureCover(options: { shown: Buffer; stored: Buffer }): Promise<Quality> {
  const { shown, stored } = options

  /*
   * The size comes from the screenshot itself, not from the element's CSS box.
   * A fractional box at a fractional device pixel ratio is rounded by the
   * compositor, and by one device pixel differently per run; measuring the
   * picture that exists is the only version that cannot throw on a rounding.
   */
  const shot = await sharp(shown).metadata()
  const width = shot.width ?? 0
  const height = shot.height ?? 0
  if (width < 8 || height < 8) throw new Error(`a ${width}×${height} screenshot has nothing to measure`)

  /* the rounded corner is the component's, not the image's: four pixels in from
     every edge is the picture the jacket actually fills */
  const inset = Math.min(4, Math.floor(Math.min(width, height) / 8))
  const innerWidth = width - inset * 2
  const innerHeight = height - inset * 2

  const meta = await sharp(stored).metadata()
  const sourceWidth = meta.width ?? 1
  const sourceHeight = meta.height ?? 1
  const scale = Math.max(width / sourceWidth, height / sourceHeight)
  /* a 1×1 source still crops one pixel, never zero: sharp refuses an empty area */
  const cropWidth = Math.max(1, Math.min(sourceWidth, Math.floor(width / scale)))
  const cropHeight = Math.max(1, Math.min(sourceHeight, Math.floor(height / scale)))

  const reference = await sharp(stored)
    .extract({
      left: Math.max(0, Math.floor((sourceWidth - cropWidth) / 2)),
      top: Math.max(0, Math.floor((sourceHeight - cropHeight) / 2)),
      width: cropWidth,
      height: cropHeight,
    })
    .resize(width, height, { kernel: 'lanczos3', fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer()

  const painted = await sharp(shown)
    .extract({ left: inset, top: inset, width: innerWidth, height: innerHeight })
    .removeAlpha()
    .raw()
    .toBuffer()

  /*
   * The painted pixels against an ideal Lanczos resample of the same bytes: the
   * one number that caught the raw 2100 px jacket (MAE 21.3, a fifth of its
   * channels off by 40) and the one that says the capped file is clean (1.4).
   *
   * `object-fit: cover` on a fractional box puts the image on a sub-pixel
   * boundary, and the browser and this reference round it differently, so the
   * comparison searches one device pixel in each direction. One pixel is the
   * whole tolerance on purpose: a real misalignment is several, and a real
   * artifact is not a shift at all.
   */
  let bestSum = Infinity
  let bestBlocked = 0
  let bestSamples = 0
  for (const dx of [0, -1, 1]) {
    for (const dy of [0, -1, 1]) {
      const left = inset + dx
      const top = inset + dy
      if (left < 0 || top < 0 || left + innerWidth > width || top + innerHeight > height) continue

      let sum = 0
      let off = 0
      let counted = 0
      for (let y = 0; y < innerHeight; y += 1) {
        for (let x = 0; x < innerWidth; x += 1) {
          const referenceAt = ((y + top) * width + (x + left)) * 3
          const paintedAt = (y * innerWidth + x) * 3
          for (let channel = 0; channel < 3; channel += 1) {
            const delta = Math.abs(painted[paintedAt + channel] - reference[referenceAt + channel])
            sum += delta
            if (delta > 40) off += 1
          }
          counted += 3
        }
      }

      if (counted > 0 && sum < bestSum) {
        bestSum = sum
        bestBlocked = off
        bestSamples = counted
      }
    }
  }

  const samples = Math.max(1, bestSamples)
  return {
    mae: bestSum === Infinity ? 0 : bestSum / samples,
    blocked: (100 * bestBlocked) / samples,
    samples,
    scale,
  }
}

/** Everything wrong with one rendered cover, in the words a failure needs. */
export function violations(quality: Quality, label: string): string[] {
  const problems: string[] = []
  if (quality.samples < 1000) problems.push(`${label}: only ${quality.samples} pixels compared`)

  /*
   * An enlargement is not a downscale and cannot be point-sampled: the worst
   * case is a soft picture, and how soft depends on the browser's own upscale
   * filter, which this suite has no business pinning. The 13:1 banner is the
   * case — a 1200×90 rendition painted into 117×176 is enlarged 1.4×, and
   * comparing that enlargement with Lanczos measures the filter, not the cap.
   * What still holds for those jackets is the envelope (`naturalWidth`), which
   * the callers assert separately.
   */
  if (quality.scale > 1.01) return problems
  if (quality.mae > COVER_LIMITS.mae) {
    problems.push(`${label}: MAE ${quality.mae.toFixed(1)} > ${COVER_LIMITS.mae}`)
  }
  if (quality.blocked > COVER_LIMITS.blocked) {
    problems.push(`${label}: ${quality.blocked.toFixed(1)}% of channels off by >40 > ${COVER_LIMITS.blocked}%`)
  }
  return problems
}
