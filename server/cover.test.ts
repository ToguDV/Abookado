/**
 * The cap a stored cover obeys (ADR-0052). These are the bytes the shelf draws,
 * so what is asserted here is what a reader sees: dimensions, encoding, and the
 * promise that a cover already small enough is not touched at all.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import sharp from 'sharp'
import { COVER_MAX_EDGE, fitCover } from './import/cover.ts'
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
