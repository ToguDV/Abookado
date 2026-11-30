#!/usr/bin/env node
/*
 * The install icons, drawn from `src/lib/palette.json` and written as PNGs.
 *
 * No dependency, no external image, no gradient: the same three spines and
 * plank as `Wordmark` on the accent colour, so the home-screen icon is the mark
 * the interface already uses. Committed output, regenerated with `npm run icons`.
 *
 *   node scripts/make-icons.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { join } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname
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

/* ------------------------------------------------------------ output -- */

mkdirSync(OUT, { recursive: true })

/* `any`: the mark fills the tile, the way a home screen shows it. */
const ANY_SIZES = [180, 192, 512]
/* `maskable`: the safe zone is the inner 80% circle, so the mark is inset. */
const MASKABLE_SIZE = 512

for (const size of ANY_SIZES) {
  const shapes = mark(size, 0)
  writeFileSync(join(OUT, `icon-${size}.png`), encodePng(size, render(size, shapes, INK.field)))
}

const inset = MASKABLE_SIZE * 0.2
const maskable = render(
  MASKABLE_SIZE,
  mark(MASKABLE_SIZE - inset * 2, inset),
  INK.field,
)
writeFileSync(join(OUT, `icon-maskable-${MASKABLE_SIZE}.png`), encodePng(MASKABLE_SIZE, maskable))

console.log(`✔ wrote ${ANY_SIZES.length + 1} icons to public/icons`)
