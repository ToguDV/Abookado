#!/usr/bin/env node
/*
 * The Android client's launcher and splash icons, drawn from the shape language
 * of `src/components/Wordmark.tsx` — spines standing on a plank — rasterised
 * with sharp and written to `mobile/assets/`.
 *
 * The mark is not the wordmark copied. `Wordmark` and `scripts/make-icons.mjs`
 * draw three upright spines of nearly equal width, which at 48 px reads as a bar
 * chart, not a shelf. Here the middle book is wider and taller, and a third book
 * leans onto it, so the silhouette says "books" before it says "columns"; the
 * plank overhangs the spines on both sides, as a shelf board does. No text, no
 * gradient, no external image: vanilla paper and moss, both read from
 * `src/lib/palette.json` so no hex is retyped here.
 *
 * The PNGs are committed output, regenerated with `npm run icons:mobile`. The
 * files are byte-identical between runs (fixed geometry, no timestamps), so a
 * re-run only shows up in git when the drawing changes. `favicon.png` is not
 * this script's — it is the sheet's and stays as it is.
 *
 *   node scripts/make-mobile-icons.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ASSETS = join(ROOT, 'mobile/assets')
const palette = JSON.parse(readFileSync(join(ROOT, 'src/lib/palette.json'), 'utf8'))

/** Paper of the icon field — the same colour `mobile/app.json` names as the adaptive background. */
const PAPER = palette.vanilla
/** The one ink of the mark: the palette's dark moss, the tone `make-icons.mjs` uses as a field. */
const MOSS = palette.axolotl

/* ------------------------------------------------------------ drawing -- */

/*
 * Geometry lives in a 24-unit grid, the box `Wordmark` and the desktop icon are
 * drawn in, so the three marks stay in one family: the plank sits on the grid's
 * bottom third, the spines are 4–5 units wide, and the whole drawing is centred
 * on (12, 12) so one `scale` moves it onto any canvas.
 */
const GRID = 24
const FLOOR = 18.3 /* the plank's top face: every book stands on this line */
const PLANK = { x: 1.9, width: 20.2, height: 2.6, radius: 0.5 }
const CORNER = 0.45 /* spine rounding: soft enough at 1024, still square at 48 px */

/** Two books standing, tallest off-centre so the row has a pitch. */
const UPRIGHT = [
  { x: 3.2, width: 4.2, top: 6.8 },
  { x: 8.4, width: 4.8, top: 3.1 },
]

/**
 * The leaning book. It pivots on its own bottom-right corner so its foot stays
 * on the plank while its top comes to rest against the tallest spine; without
 * that diagonal the row is a histogram. −15° puts the book's top-left corner
 * just inside the tall spine (a touch, not a gap): a gap reads as a book about
 * to fall, and past −17° the two merge into one wedge at 48 px.
 */
const LEANING = { x: 15.8, width: 4.1, height: 13, tilt: -15 }

const rect = (fill, x, y, width, height, radius) =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${fill}"/>`

/** The mark, one colour, in grid units. */
function mark(fill) {
  const books = UPRIGHT.map((book) =>
    rect(fill, book.x, book.top, book.width, FLOOR - book.top, CORNER),
  )
  const pivotX = LEANING.x + LEANING.width
  const leaning = `<g transform="rotate(${LEANING.tilt} ${pivotX} ${FLOOR})">${rect(
    fill,
    LEANING.x,
    FLOOR - LEANING.height,
    LEANING.width,
    LEANING.height,
    CORNER,
  )}</g>`
  return `${books.join('')}${leaning}${rect(fill, PLANK.x, FLOOR, PLANK.width, PLANK.height, PLANK.radius)}`
}

const CANVAS = 1024
const CENTRE = CANVAS / 2

/**
 * The canvas at `scale` px per grid unit, the mark centred on it. `field` paints
 * the paper under the mark; leave it out and the layer is transparent, which is
 * what an adaptive icon's foreground and monochrome layers are.
 */
function svg({ fill, field, scale }) {
  const paper = field ? `<rect width="${CANVAS}" height="${CANVAS}" fill="${field}"/>` : ''
  const drawing = `<g transform="translate(${CENTRE} ${CENTRE}) scale(${scale}) translate(${-GRID / 2} ${-GRID / 2})">${mark(fill)}</g>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}" viewBox="0 0 ${CANVAS} ${CANVAS}">${paper}${drawing}</svg>`
}

/**
 * The adaptive icon's background layer: a flat plate of paper and nothing else.
 * Android draws it under the foreground, so a mark here would be drawn twice.
 */
function plate(fill) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}" viewBox="0 0 ${CANVAS} ${CANVAS}"><rect width="${CANVAS}" height="${CANVAS}" fill="${fill}"/></svg>`
}

/* --------------------------------------------------------- safe zone -- */

/**
 * An adaptive icon is 108 dp square but only the inner 72 dp is ever shown, and
 * a round-masked launcher clips to the inner **66 dp circle** (33 dp of radius,
 * measured from the centre). Everything a reader must see goes inside that
 * circle, so the foreground's mark is far smaller on its canvas than the
 * legacy icon's — on screen they look the same size once Android crops it.
 *
 * The points that matter are the corners, not the bounding box: the plank's two
 * ends sit at the bottom of the drawing, the farthest thing from the centre.
 */
const SAFE_RADIUS = (33 / 108) * CANVAS
/** Kept off the mask's edge: an antialiased corner must not be the last pixel. */
const SAFE_MARGIN = 10

/** Every extreme point of the mark, in grid units, leaned book included. */
function extremes() {
  const points = []
  const corners = (x, y, width, height) => [
    [x, y],
    [x + width, y],
    [x + width, y + height],
    [x, y + height],
  ]

  points.push(...corners(PLANK.x, FLOOR, PLANK.width, PLANK.height))
  for (const book of UPRIGHT) {
    points.push(...corners(book.x, book.top, book.width, FLOOR - book.top))
  }

  /* the leaning book's corners, turned about its foot the way the SVG turns them */
  const pivotX = LEANING.x + LEANING.width
  const radians = (LEANING.tilt * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  for (const [x, y] of corners(
    LEANING.x,
    FLOOR - LEANING.height,
    LEANING.width,
    LEANING.height,
  )) {
    const dx = x - pivotX
    const dy = y - FLOOR
    points.push([pivotX + dx * cos - dy * sin, FLOOR + dx * sin + dy * cos])
  }

  return points
}

const REACH = Math.max(
  ...extremes().map(([x, y]) => Math.hypot(x - GRID / 2, y - GRID / 2)),
)

/** Largest scale whose farthest corner still clears the 66 dp circle. */
const FOREGROUND_SCALE = (SAFE_RADIUS - SAFE_MARGIN) / REACH

/**
 * The legacy icons have no mask: all 1024 px are visible, so the mark can sit
 * at 68% of the canvas — the same optical size the foreground reaches once
 * Android crops it to the 72 dp viewport (≈ 66%), never so large that a launcher
 * that rounds the corners of a legacy icon touches a spine.
 */
const LEGACY_SCALE = (0.68 * CANVAS) / PLANK.width

/* -------------------------------------------------------------- output -- */

mkdirSync(ASSETS, { recursive: true })

/**
 * Rasterise and write one PNG.
 *
 * An opaque picture — the legacy icon, the splash, the adaptive plate — drops
 * its alpha channel, because a launcher that finds one may draw the icon over
 * its own furniture.
 *
 * A transparent layer is laid over a solid plate of its own ink and the drawing
 * is used as the mask (`dest-in`). The colour is then the plate's and only the
 * alpha ramps: rasterised straight from the SVG, a translucent edge keeps the
 * colour the renderer had to un-premultiply, which is off by far more than a
 * rounding step, and Android reads these two layers as masks and nothing else.
 */
async function write(name, source, { ink, opaque }) {
  const drawn = await sharp(Buffer.from(source), { density: 72 }).png().toBuffer()
  const image = opaque
    ? sharp(drawn).removeAlpha()
    : sharp(Buffer.from(plate(ink))).composite([{ input: drawn, blend: 'dest-in' }])
  const png = await image
    .png({ compressionLevel: 9, adaptiveFiltering: false, palette: false })
    .toBuffer()

  writeFileSync(join(ASSETS, name), png)
  const { width, height, channels } = await sharp(png).metadata()
  console.log(`  ${name.padEnd(30)} ${width}×${height}  ${channels}ch  ${png.length} B`)
}

console.log('mobile icons → mobile/assets')

/* the app icon: vanilla paper, moss mark, opaque */
await write('icon.png', svg({ fill: MOSS, field: PAPER, scale: LEGACY_SCALE }), {
  ink: MOSS,
  opaque: true,
})
/* same picture for the splash, so the splash is the icon and not a cousin */
await write('splash-icon.png', svg({ fill: MOSS, field: PAPER, scale: LEGACY_SCALE }), {
  ink: MOSS,
  opaque: true,
})
/* the adaptive background is a plate, not a picture: the mark is its own layer */
await write('android-icon-background.png', plate(PAPER), { ink: PAPER, opaque: true })
await write(
  'android-icon-foreground.png',
  svg({ fill: MOSS, field: null, scale: FOREGROUND_SCALE }),
  { ink: MOSS, opaque: false },
)
/*
 * Themed icons are tinted by Android from the layer's alpha alone, so the colour
 * here is only a mask: the brand's paper keeps the file inside the palette
 * instead of introducing a white nobody chose.
 */
await write(
  'android-icon-monochrome.png',
  svg({ fill: PAPER, field: null, scale: FOREGROUND_SCALE }),
  { ink: PAPER, opaque: false },
)

console.log(
  `  foreground mark keeps a ${Math.round(REACH * FOREGROUND_SCALE)} px reach of the ${Math.round(
    SAFE_RADIUS,
  )} px safe circle`,
)
