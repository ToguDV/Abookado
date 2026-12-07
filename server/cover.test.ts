/**
 * The cap a stored cover obeys (ADR-0052). These are the bytes the shelf draws,
 * so what is asserted here is what a reader sees: dimensions, encoding, and the
 * promise that a cover already small enough is not touched at all.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import sharp from 'sharp'
import { COVER_WIDTHS, isCoverWidth } from '../shared/books.ts'
import { coverRendition } from './catalogue/rendition.ts'
import { absolutePath, createStorage, writeBytes } from './catalogue/storage.ts'
import { COVER_MAX_EDGE, fitCover, renderCover } from './import/cover.ts'
import { coverImage, TINY_PNG } from './test/fixtures.ts'

function size(data: Buffer) {
  return sharp(data).metadata().then((metadata) => ({
    width: metadata.width ?? 0,
    height: metadata.height ?? 0,
    format: metadata.format,
  }))
}

test('a huge jacket is scaled down to the cap, keeping its shape', async () => {
  /* the worst case seen in a real library: a 2100×2756 PNG of 2.3 MB */
  const big = await coverImage(2100, 2756)
  const fitted = await fitCover({ data: big, mime: 'image/png', extension: 'png' })

  const { width, height, format } = await size(fitted.data)
  assert.equal(fitted.mime, 'image/jpeg')
  assert.equal(fitted.extension, 'jpg')
  assert.equal(format, 'jpeg')
  assert.equal(Math.max(width, height), COVER_MAX_EDGE)
  assert.ok(Math.abs(width / height - 2100 / 2756) < 0.01, 'the jacket keeps its aspect')
  assert.ok(fitted.data.length < big.length)
})

test('a cover already inside the cap is stored byte for byte', async () => {
  const small = await coverImage(600, 900)
  const fitted = await fitCover({ data: small, mime: 'image/png', extension: 'png' })

  assert.equal(fitted.data, small, 'the very same buffer: no re-encode')
  assert.equal(fitted.mime, 'image/png')
  assert.equal(fitted.extension, 'png')
})

test('the 1×1 fixture is not rewritten either', async () => {
  const fitted = await fitCover({ data: TINY_PNG, mime: 'image/png', extension: 'png' })
  assert.equal(fitted.data, TINY_PNG)
})

test('width alone over the cap is enough', async () => {
  const wide = await coverImage(COVER_MAX_EDGE * 2 + 1, 200)
  const fitted = await fitCover({ data: wide, mime: 'image/png', extension: 'png' })

  const { width, height } = await size(fitted.data)
  assert.equal(width, COVER_MAX_EDGE)
  assert.equal(height, 100, 'the aspect ratio survives the sideways scale')
})

test('an unreadable image is kept as it arrived', async () => {
  /* the magic bytes promise a PNG; the rest of the file does not deliver */
  const broken = Buffer.concat([TINY_PNG.subarray(0, 8), Buffer.alloc(64, 0x41)])
  const fitted = await fitCover({ data: broken, mime: 'image/png', extension: 'png' })

  assert.equal(fitted.data, broken)
  assert.equal(fitted.mime, 'image/png')
})

test('a transparent jacket is flattened onto paper, not onto black', async () => {
  const clear = await sharp({
    create: { width: 1400, height: 1400, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .png()
    .toBuffer()

  const fitted = await fitCover({ data: clear, mime: 'image/png', extension: 'png' })
  const { data, info } = await sharp(fitted.data)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  assert.equal(info.channels, 3)
  assert.deepEqual([...data.subarray(0, 3)], [255, 255, 255])
})

test('force re-encodes a cover the cap would have left alone', async () => {
  const small = await coverImage(600, 900)

  const kept = await fitCover({ data: small, mime: 'image/png', extension: 'png' })
  assert.equal(kept.data, small)

  const remade = await fitCover({ data: small, mime: 'image/png', extension: 'png' }, { force: true })
  assert.notEqual(remade.data, small, 'a library capped under an older encoder can be remade')
  assert.equal(remade.mime, 'image/jpeg')
  assert.deepEqual(await size(remade.data), { width: 600, height: 900, format: 'jpeg' })
})

/**
 * Every shape a jacket can be, through the one function both write paths call.
 *
 * The e2e suite (`e2e/covers.spec.ts`, `e2e/desktop-covers.ts`) proves the
 * painted pixels; this is the cheap half of the same promise, and it is the
 * half that holds for every client: whatever the file carried, what leaves the
 * server is inside the cap, keeps its shape, and still decodes. A cover the
 * importer refuses to read is the one thing that is allowed through untouched.
 */
const SHAPES: ReadonlyArray<readonly [string, number, number]> = [
  ['the worst case seen in a real library', 2100, 2756],
  ['the largest a 200 MB import can carry', 4000, 6000],
  ['a square', 2500, 2500],
  ['a 13:1 banner', 4000, 300],
  ['a 1:13 strip', 200, 4000],
  ['one pixel over the cap', 1201, 1801],
  ['exactly the cap', 1200, 1800],
  ['one pixel under it', 1199, 1799],
  ['a normal jacket', 600, 900],
  ['a square thumbnail', 400, 400],
  ['a wide odd size', 1333, 777],
  ['a tiny square', 12, 12],
  ['a single pixel', 1, 1],
]

for (const [what, width, height] of SHAPES) {
  test(`${what} (${width}×${height}) comes out inside the cap, in shape`, async () => {
    const fitted = await fitCover({ data: await coverImage(width, height), mime: 'image/png', extension: 'png' })
    const { width: gotWidth, height: gotHeight } = await size(fitted.data)

    assert.ok(
      Math.max(gotWidth, gotHeight) <= COVER_MAX_EDGE,
      `stored ${gotWidth}×${gotHeight}, over the ${COVER_MAX_EDGE} px cap`,
    )
    assert.ok(
      Math.abs(gotWidth / gotHeight - width / height) < 0.02,
      `the jacket's shape changed: ${width}×${height} became ${gotWidth}×${gotHeight}`,
    )
    assert.ok(
      Math.max(gotWidth, gotHeight) <= Math.max(width, height),
      'a cover is never enlarged',
    )
  })
}

/**
 * The rendition a box actually paints (ADR-0053).
 *
 * `fitCover` above keeps a stored jacket inside the range a compositor can
 * reduce; `renderCover` is what stops the reduction from happening at all. What
 * matters here is the same three things — the size, the shape, and the promise
 * not to touch what it cannot improve — because the route answers with the
 * stored file whenever this function says no.
 */
test('a rendition is exactly the width the ladder asked for', async () => {
  const jacket = await coverImage(2100, 2756)
  const rendered = await renderCover(jacket, 192)
  assert.ok(rendered)

  const { width, height, format } = await size(rendered)
  assert.equal(width, 192)
  assert.equal(format, 'jpeg')
  assert.ok(Math.abs(width / height - 2100 / 2756) < 0.01, 'the jacket keeps its shape')
})

test('every rung of the ladder renders, smallest to largest', async () => {
  const jacket = await coverImage(1400, 2100)

  let previous = 0
  for (const rung of COVER_WIDTHS) {
    const rendered = await renderCover(jacket, rung)
    assert.ok(rendered)
    const { width } = await size(rendered)
    assert.equal(width, rung)
    assert.ok(width > previous, `${rung} px comes after ${previous} px`)
    previous = width
  }
})

test('a jacket narrower than the rung is not enlarged', async () => {
  const small = await coverImage(120, 180)

  /* the very same buffer: interpolating detail the file does not have is not a
     rendition, it is a guess with a size on it */
  assert.equal(await renderCover(small, COVER_WIDTHS[0]), small)
})

test('a jacket that does not decode has no rendition', async () => {
  const broken = Buffer.concat([TINY_PNG.subarray(0, 8), Buffer.alloc(64, 0x41)])
  assert.equal(await renderCover(broken, COVER_WIDTHS[0]), null)
})

test('the ladder is the contract: nothing else is a width', () => {
  for (const width of COVER_WIDTHS) assert.equal(isCoverWidth(width), true)
  for (const width of [0, 100, 200, 449, 1200, -192, 1.5]) {
    assert.equal(isCoverWidth(width), false, `${width} is not on the ladder`)
  }
})

test('a rendition is smaller than the jacket it came from', async () => {
  /* a photograph, not flat colour: a flat 900 px jacket compresses to less than
     its 320 px rendition and would make this a test of PNG, not of the cap */
  const jacket = await sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1800">
         <rect width="1200" height="1800" fill="#b22b33"/>
         ${Array.from({ length: 60 }, (_, index) => `<circle cx="${20 + index * 19}" cy="${30 + (index % 9) * 190}" r="14" fill="#fafafa"/>`).join('')}
       </svg>`,
    ),
  )
    .png()
    .toBuffer()

  const rendered = await renderCover(jacket, COVER_WIDTHS[1])
  assert.ok(rendered)
  assert.ok(rendered.length < jacket.length, `${rendered.length} B of ${jacket.length} B`)
})

/**
 * The memo, which is the one part of a rendition that does not exist on disk
 * (ADR-0053). A shelf page asks for the same jacket at the same width more than
 * once — the rail and the grid name the same book — and a `sharp` call per
 * request on a 1-core VPS is the cost this is here to remove.
 */
test('a rendition is memoised by jacket and width, not re-read from disk', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-rendition-'))
  try {
    const storage = createStorage(dir)
    const path = 'covers/memo.jpg'
    const jacket = await sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1350">
           <rect width="900" height="1350" fill="#2f4858"/>
           <circle cx="450" cy="600" r="300" fill="#f2e9d8"/>
         </svg>`,
      ),
    )
      .png()
      .toBuffer()
    await writeBytes(storage, path, jacket)

    /* no extension in the tag: it is the book hash and the cover version */
    const cover = { path, mime: 'image/png', tag: 'memois-test-cover-1' }
    const first = await coverRendition(storage, cover, COVER_WIDTHS[1])
    assert.ok(first)
    assert.equal(first.mime, 'image/jpeg')
    assert.deepEqual(await size(first.data), { width: COVER_WIDTHS[1], height: 288, format: 'jpeg' })

    /* the file leaves the disk: a memo that answers anyway is the only way to
       tell a cached rendition from a second read and a second `sharp` pass */
    rmSync(absolutePath(storage, path))
    const second = await coverRendition(storage, cover, COVER_WIDTHS[1])
    assert.deepEqual(second, first)

    /* a different width is a different rendition, not a cache hit */
    assert.equal(await coverRendition(storage, cover, COVER_WIDTHS[0]), null)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
