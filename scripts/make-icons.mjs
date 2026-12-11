#!/usr/bin/env node
/*
 * The install icons, drawn from `src/lib/palette.json` and written as PNGs —
 * plus the desktop shell's `electron/assets/icon.png`, `.icns` and `.ico`,
 * which are the same drawing at the sizes those formats carry.
 *
 * No dependency, no external image, no gradient: the same three spines and
 * plank as `Wordmark` on the accent colour, so the home-screen icon and the
 * desktop icon are the mark the interface already uses. Committed output,
 * regenerated with `npm run icons`.
 *
 *   node scripts/make-icons.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const OUT = join(ROOT, 'public/icons')
const palette = JSON.parse(readFileSync(join(ROOT, 'src/lib/palette.json'), 'utf8'))

/** Supersampling factor: rects are drawn big and box-filtered down, so edges are smooth. */
const AA = 4

function hexToRgb(hex) {
  const value = Number.parseInt(hex.replace('#', ''), 16)
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff]
}

const INK = {
  field: hexToRgb(palette.axolotl),
  spine: hexToRgb(palette.jet),
  warm: hexToRgb(palette.vanilla),
}

/**
 * The mark in a 24×24 box, straight from `Wordmark`: three spines of different
 * heights standing on one plank. `scale` maps that box onto the icon.
 */
function mark(scale, offset) {
  const unit = scale / 24
  const rect = (x, y, width, height, color) => ({
    x: offset + x * unit,
    y: offset + y * unit,
    width: width * unit,
    height: height * unit,
    color,
  })

  return [
    rect(3.2, 9.5, 3.4, 9.5, INK.spine),
    rect(8.6, 5.5, 3.4, 13.5, INK.warm),
    rect(14, 8.5, 3.4, 10.5, INK.spine),
    rect(2.4, 19.9, 19.2, 1.3, INK.spine),
  ]
}

/** RGBA pixels at `size`, with `shapes` painted over the field. */
function render(size, shapes, field) {
  const big = size * AA
  const pixels = new Uint8Array(big * big * 4)

  for (let index = 0; index < big * big; index += 1) {
    pixels.set([...field, 255], index * 4)
  }

  for (const { x, y, width, height, color } of shapes) {
    const left = Math.max(0, Math.round(x * AA))
    const top = Math.max(0, Math.round(y * AA))
    const right = Math.min(big, Math.round((x + width) * AA))
    const bottom = Math.min(big, Math.round((y + height) * AA))
    for (let py = top; py < bottom; py += 1) {
      for (let px = left; px < right; px += 1) {
        pixels.set([...color, 255], (py * big + px) * 4)
      }
    }
  }

  /* box filter: the average of each AA×AA block is one output pixel */
  const out = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const sums = [0, 0, 0, 0]
      for (let sy = 0; sy < AA; sy += 1) {
        for (let sx = 0; sx < AA; sx += 1) {
          const at = ((y * AA + sy) * big + (x * AA + sx)) * 4
          for (let channel = 0; channel < 4; channel += 1) sums[channel] += pixels[at + channel]
        }
      }
      out.set(
        sums.map((sum) => Math.round(sum / (AA * AA))),
        (y * size + x) * 4,
      )
    }
  }

  return out
}

/* --------------------------------------------------------------- png -- */

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  }
  return value >>> 0
})

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

function encodePng(size, rgba) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8 /* bit depth */
  header[9] = 6 /* RGBA */
  header[10] = 0
  header[11] = 0
  header[12] = 0

  /* one filter byte (none) per scanline */
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y += 1) {
    const at = y * (size * 4 + 1)
    raw[at] = 0
    Buffer.from(rgba.buffer, rgba.byteOffset + y * size * 4, size * 4).copy(raw, at + 1)
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/* ---------------------------------------------- ico / icns containers -- */

/**
 * The PNG at `size`, rendered once and shared by every container that carries
 * it — the web icons cache their 512 here so the desktop `.png` is the same
 * drawing, and the `.icns`/`.ico` entries below reuse a size instead of
 * rendering it twice. Fresh renders, never resizes: the mark is rectangles,
 * so it is redrawn sharp at 1024 rather than upscaled blurry from 512.
 */
const pngCache = new Map()

function pngAt(size) {
  if (!pngCache.has(size)) {
    pngCache.set(size, encodePng(size, render(size, mark(size, 0), INK.field)))
  }
  return pngCache.get(size)
}

/**
 * Apple's container: the magic, the total length, then entries of a fixed
 * four-letter type, their length (header included) and the PNG. The types are
 * the sizes macOS asks for — `ic07`–`ic10` are 128–1024 px, `ic11`–`ic14` the
 * same pictures at double density under their own names — and every payload
 * is PNG, which is what an `.icns` has carried since 10.5. electron-builder
 * wants a 512 px-or-larger entry to build the icon set from; 1024 is here.
 */
const ICNS_SIZES = [
  ['icp4', 16],
  ['icp5', 32],
  ['icp6', 64],
  ['ic07', 128],
  ['ic08', 256],
  ['ic09', 512],
  ['ic10', 1024],
  ['ic11', 32],
  ['ic12', 64],
  ['ic13', 256],
  ['ic14', 512],
]

function encodeIcns(entries) {
  const body = Buffer.concat(
    entries.map(([type, size]) => {
      const data = pngAt(size)
      const header = Buffer.alloc(8)
      header.write(type, 0, 'latin1')
      header.writeUInt32BE(data.length + 8, 4)
      return Buffer.concat([header, data])
    }),
  )
  const header = Buffer.alloc(8)
  header.write('icns', 0, 'latin1')
  header.writeUInt32BE(body.length + 8, 4)
  return Buffer.concat([header, body])
}

/**
 * Windows' container: a header, one 16-byte directory entry per size, then the
 * images at the offsets the directory promises. A size byte of 0 means 256 —
 * a byte cannot say it plainly. The images are PNGs, which Windows has
 * accepted for the large entries since Vista; rcedit and electron-builder
 * read them as happily as a BMP, and the 256 px entry they insist on is here.
 */
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]

function encodeIco(sizes) {
  const images = sizes.map(pngAt)
  const header = Buffer.alloc(6 + sizes.length * 16)
  /* reserved stays zero, the type is 1 (icon, not cursor) */
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)

  let offset = header.length
  sizes.forEach((size, index) => {
    const at = 6 + index * 16
    header[at] = size === 256 ? 0 : size
    header[at + 1] = size === 256 ? 0 : size
    /* colour count and the reserved byte stay 0: 32-bit entries need no palette */
    header.writeUInt16LE(1, at + 4) /* planes */
    header.writeUInt16LE(32, at + 6) /* bits per pixel */
    header.writeUInt32LE(images[index].length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += images[index].length
  })

  return Buffer.concat([header, ...images])
}

/* ------------------------------------------------------------ output -- */

mkdirSync(OUT, { recursive: true })

/* `any`: the mark fills the tile, the way a home screen shows it. */
const ANY_SIZES = [180, 192, 512]
/* `maskable`: the safe zone is the inner 80% circle, so the mark is inset. */
const MASKABLE_SIZE = 512

for (const size of ANY_SIZES) {
  const png = pngAt(size)
  writeFileSync(join(OUT, `icon-${size}.png`), png)
}

const inset = MASKABLE_SIZE * 0.2
const maskable = render(
  MASKABLE_SIZE,
  mark(MASKABLE_SIZE - inset * 2, inset),
  INK.field,
)
writeFileSync(join(OUT, `icon-maskable-${MASKABLE_SIZE}.png`), encodePng(MASKABLE_SIZE, maskable))

console.log(`✔ wrote ${ANY_SIZES.length + 1} icons to public/icons`)

/*
 * The desktop shell's set, in the same directory electron-builder reads its
 * Linux, macOS and Windows icons from. `icon.png` is the cached 512 render the
 * web icon above is written from, so the two files stay byte-identical.
 */
const DESKTOP_OUT = join(ROOT, 'electron/assets')
mkdirSync(DESKTOP_OUT, { recursive: true })
writeFileSync(join(DESKTOP_OUT, 'icon.png'), pngAt(512))
writeFileSync(join(DESKTOP_OUT, 'icon.icns'), encodeIcns(ICNS_SIZES))
writeFileSync(join(DESKTOP_OUT, 'icon.ico'), encodeIco(ICO_SIZES))
console.log(`✔ wrote icon.png, icon.icns and icon.ico to electron/assets`)
