/**
 * The cap a stored cover obeys (ADR-0052). These are the bytes the shelf draws,
 * so what is asserted here is what a reader sees: dimensions, encoding, and the
 * promise that a cover already small enough is not touched at all.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import fsp from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { after, test } from 'node:test'
import sharp from 'sharp'
import { COVER_WIDTHS, isCoverWidth, type BookDetail, type UploadBookResponse } from '../shared/books.ts'
import { buildApp } from './app.ts'
import { createSession } from './auth/session-store.ts'
import { upsertOwner } from './auth/service.ts'
import { coverRendition } from './catalogue/rendition.ts'
import { absolutePath, createStorage, writeBytes } from './catalogue/storage.ts'
import { loadConfig } from './config.ts'
import { openDatabase, type Db } from './db.ts'
import { COVER_MAX_EDGE, fitCover, renderCover } from './import/cover.ts'
import { buildEpub, coverImage, TINY_GIF, TINY_PNG } from './test/fixtures.ts'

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

test('a rendition carries the unsharp mask the encoder promises', async () => {
  const stripes = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1350">
       <rect width="900" height="1350" fill="#fff"/>
       ${Array.from({ length: 30 }, (_, index) => `<rect x="${index * 30}" y="0" width="15" height="1350" fill="#000"/>`).join('')}
     </svg>`,
  )
  const source = await sharp(stripes).png().toBuffer()
  const rendered = await renderCover(source, 192)
  assert.ok(rendered)

  const encoded = (sharpen: boolean) => {
    const pipeline = sharp(source, { failOn: 'none' })
      .resize({ width: 192, kernel: 'lanczos3' })
      .flatten({ background: { r: 255, g: 255, b: 255 } })
    if (sharpen) pipeline.sharpen({ sigma: 0.5 })
    return pipeline
      .jpeg({ quality: 88, mozjpeg: true, chromaSubsampling: '4:4:4' })
      .toBuffer()
  }

  assert.ok(rendered.equals(await encoded(true)), 'the rendition applies the σ 0.5 unsharp mask')
  assert.ok(!rendered.equals(await encoded(false)), 'not a plain unsharpened downscale')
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

/**
 * The write's precondition (ADR-0080).
 *
 * A PDF's page one is painted by the client, and rendering it over byte ranges
 * takes seconds. The owner can put their own image on the imported book inside
 * that window, so two writes reach the route and the one that must lose is the
 * one the owner never made. `?coverVersion=` is how a client says which jacket
 * its write was decided against; a version the row no longer has is refused, and
 * the refusal must not take a file with it.
 */
const USERNAME = 'owner'
const PASSWORD = 'correct-horse-battery'
const writeDirs: string[] = []

after(() => {
  for (const dir of writeDirs) rmSync(dir, { recursive: true, force: true })
})

function coverSetup() {
  const dir = mkdtempSync(join(tmpdir(), 'library-cover-write-'))
  writeDirs.push(dir)

  const db = openDatabase(':memory:')
  const config = loadConfig({
    databasePath: ':memory:',
    dataDir: dir,
    cookieSecure: false,
    sessionTtlMs: 60_000,
  })
  upsertOwner(db, USERNAME, PASSWORD)

  const app = buildApp({ db, config })
  const { token } = createSession(db, 1, config.sessionTtlMs)

  return { app, db, dir, cookie: `library_session=${token}` }
}

/** A book with no cover of its own: the slot the owner's image goes into is empty. */
async function importBareBook(
  app: ReturnType<typeof buildApp>,
  cookie: string,
): Promise<BookDetail> {
  const boundary = '----library-cover-write-upload'
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="scan.epub"\r\n` +
      `Content-Type: application/epub+zip\r\n\r\n`,
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)

  const response = await app.inject({
    method: 'POST',
    url: '/api/books',
    headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([head, buildEpub({ title: 'Scanned', authors: ['A'], cover: false }), tail]),
  })

  assert.equal(response.statusCode, 201)
  const book = (response.json() as UploadBookResponse).book
  assert.equal(book.hasCover, false)
  assert.equal(book.coverVersion, 0)
  return book
}

/** `version` is the precondition the client claims; `undefined` leaves it out. */
function putCover(
  app: ReturnType<typeof buildApp>,
  cookie: string,
  id: number,
  data: Buffer,
  version?: number,
) {
  const boundary = '----library-cover-write-put'
  const gif = data.equals(TINY_GIF)
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="cover"; ` +
      `filename="${gif ? 'cover.gif' : 'cover.png'}"\r\n` +
      `Content-Type: ${gif ? 'image/gif' : 'image/png'}\r\n\r\n`,
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)
  const query = version === undefined ? '' : `?coverVersion=${version}`

  return app.inject({
    method: 'PUT',
    url: `/api/books/${id}/cover${query}`,
    headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([head, data, tail]),
  })
}

function coverWrite(db: Db, id: number) {
  return db.prepare('select custom_cover_path, cover_version from book where id = ?').get(id) as {
    custom_cover_path: string | null
    cover_version: number
  }
}

/** Every file in `covers/`: one of them is the jacket, the rest is a leak. */
function storedCovers(dir: string): string[] {
  return readdirSync(join(dir, 'covers')).sort()
}

test('a cover write carrying a stale version is refused, and moves neither row nor file', async () => {
  const { app, db, dir, cookie } = coverSetup()
  const book = await importBareBook(app, cookie)

  const own = await putCover(app, cookie, book.id, TINY_GIF, 0)
  assert.equal(own.statusCode, 200)
  assert.equal((own.json() as { book: BookDetail }).book.coverVersion, 1)

  const stored = coverWrite(db, book.id)
  assert.ok(stored.custom_cover_path)
  assert.equal(stored.cover_version, 1)
  assert.ok(existsSync(join(dir, stored.custom_cover_path)))

  /* the paint finished after the owner's upload and still believes version 0 */
  const late = await putCover(app, cookie, book.id, TINY_PNG, 0)
  assert.equal(late.statusCode, 409)
  assert.equal((late.json() as { error: string }).error, 'cover_conflict')

  const after = coverWrite(db, book.id)
  assert.equal(after.custom_cover_path, stored.custom_cover_path, 'the row was not rewritten')
  assert.equal(after.cover_version, stored.cover_version, 'a refused write moves no version')
  assert.ok(existsSync(join(dir, stored.custom_cover_path)), 'the owner image is still on disk')

  /* and the bytes the refused write did write are gone: nothing is left behind */
  assert.deepEqual(storedCovers(dir), [basename(stored.custom_cover_path)])

  const served = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/cover`,
    headers: { cookie },
  })
  assert.equal(served.statusCode, 200)
  assert.ok(served.rawPayload.equals(TINY_GIF))

  await app.close()
})

test('a refused write does not unlink bytes the winning row names', async () => {
  const { app, db, dir, cookie } = coverSetup()
  const book = await importBareBook(app, cookie)

  /* the same picture from both writers: the paint and the dialog can pick one
     file, and its path is the image digest — so the loser's bytes are the winner's */
  const own = await putCover(app, cookie, book.id, TINY_GIF, 0)
  assert.equal(own.statusCode, 200)
  const stored = coverWrite(db, book.id)

  const late = await putCover(app, cookie, book.id, TINY_GIF, 0)
  assert.equal(late.statusCode, 409)
  assert.ok(stored.custom_cover_path)
  assert.ok(existsSync(join(dir, stored.custom_cover_path)), 'the file both writes name survives')
  assert.deepEqual(storedCovers(dir), [basename(stored.custom_cover_path)])

  await app.close()
})

test('a stale cover write never unlinks the picture a concurrent upload commits', async () => {
  const { app, db, dir, cookie } = coverSetup()
  const book = await importBareBook(app, cookie)

  const originalUnlink = fsp.unlink
  let release!: () => void
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  let reached!: () => void
  const reachedUnlink = new Promise<void>((resolve) => {
    reached = resolve
  })
  let pending = true
  fsp.unlink = (async (...args: Parameters<typeof originalUnlink>) => {
    if (pending) {
      pending = false
      reached()
      await released
    }
    return originalUnlink(...args)
  }) as typeof fsp.unlink
  syncBuiltinESMExports()

  try {
    /* stale write expects version 1 while the row is at 0; both upload the
       same image, so both name the same content-addressed path */
    const stale = putCover(app, cookie, book.id, TINY_GIF, 1)
    await reachedUnlink

    const current = await putCover(app, cookie, book.id, TINY_GIF, 0)
    assert.equal(current.statusCode, 200)
    release()

    const late = await stale
    assert.equal(late.statusCode, 409)
    assert.equal((late.json() as { error: string }).error, 'cover_conflict')

    const stored = coverWrite(db, book.id)
    assert.ok(stored.custom_cover_path)
    assert.equal(stored.cover_version, 1)
    assert.ok(existsSync(join(dir, stored.custom_cover_path)), 'the winning row still has its cover')

    const served = await app.inject({
      method: 'GET',
      url: `/api/books/${book.id}/cover`,
      headers: { cookie },
    })
    assert.equal(served.statusCode, 200)
    assert.ok(served.rawPayload.equals(TINY_GIF))
  } finally {
    release()
    fsp.unlink = originalUnlink
    syncBuiltinESMExports()
    await app.close()
  }
})

test('a cover write carrying the current version replaces the image it displaced', async () => {
  const { app, db, dir, cookie } = coverSetup()
  const book = await importBareBook(app, cookie)

  const first = await putCover(app, cookie, book.id, TINY_GIF, 0)
  assert.equal(first.statusCode, 200)
  const displaced = coverWrite(db, book.id).custom_cover_path
  assert.ok(displaced)

  const second = await putCover(app, cookie, book.id, TINY_PNG, 1)
  assert.equal(second.statusCode, 200)
  assert.equal((second.json() as { book: BookDetail }).book.coverVersion, 2)

  const stored = coverWrite(db, book.id)
  assert.ok(stored.custom_cover_path)
  assert.notEqual(stored.custom_cover_path, displaced)
  assert.ok(existsSync(join(dir, stored.custom_cover_path)))
  assert.equal(existsSync(join(dir, displaced)), false, 'the image it replaced is gone')
  assert.deepEqual(storedCovers(dir), [basename(stored.custom_cover_path)])

  await app.close()
})

test('rewriting a jacket swaps the file, so no reader sees a truncated one', async () => {
  const { app, db, dir, cookie } = coverSetup()
  const book = await importBareBook(app, cookie)

  const first = await putCover(app, cookie, book.id, TINY_GIF, 0)
  assert.equal(first.statusCode, 200)
  const path = coverWrite(db, book.id).custom_cover_path
  assert.ok(path)
  const before = statSync(join(dir, path)).ino

  /* the same picture again: the bytes' own digest names the file, so this write
     rewrites the path the row already names — the case two tabs, or a client
     retrying a slow upload, produce on their own */
  const second = await putCover(app, cookie, book.id, TINY_GIF, 1)
  assert.equal(second.statusCode, 200)
  const after = coverWrite(db, book.id).custom_cover_path
  assert.equal(after, path, 'one picture, one path')

  /* The consequence, not the mechanism: a rename swaps the directory entry, so a
     GET that lands mid-write reads either the whole old jacket or the whole new
     one. An in-place `writeFile` truncates the file a row already names first, so
     the cover route answers a fragment for the length of the write, and a write
     that dies leaves a truncated jacket nothing can reclaim: the row names it, so
     `npm run gc` keeps it for ever (ADR-0075). */
  const rewritten = statSync(join(dir, path)).ino
  assert.notEqual(rewritten, before, `the rewrite truncated inode ${before} in place`)
  assert.ok(readFileSync(join(dir, path)).equals(TINY_GIF), 'and the bytes are the whole picture')

  await app.close()
})

test('a jacket whose file vanished answers a 404 nothing may cache', async () => {
  const { app, db, dir, cookie } = coverSetup()
  const book = await importBareBook(app, cookie)

  const stored = await putCover(app, cookie, book.id, TINY_GIF, 0)
  assert.equal(stored.statusCode, 200)
  const path = coverWrite(db, book.id).custom_cover_path
  assert.ok(path)

  /* the row names a file that is not there: a failed unlink, a restore, or the
   * truncating write this route used to do. The read throws and the route
   * answers 404. */
  rmSync(join(dir, path))

  const missing = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/cover`,
    headers: { cookie },
  })
  assert.equal(missing.statusCode, 404)

  /* a 404 is cacheable by default, so the tag and the jacket's 24-hour policy
   * would turn one missing file into a day of "no cover" — and a client that
   * stored it would revalidate to a `304`, told its error is still fresh. The
   * instance's hook fills `no-store` because the route set no policy. */
  assert.equal(missing.headers['etag'], undefined, 'an error carries no tag to revalidate')
  assert.equal(missing.headers['cache-control'], 'no-store', 'an error is never cacheable')

  await app.close()
})

test('a cover write with no version is the unconditional one an older shell sends', async () => {
  const { app, db, cookie } = coverSetup()
  const book = await importBareBook(app, cookie)

  const first = await putCover(app, cookie, book.id, TINY_GIF)
  assert.equal(first.statusCode, 200)
  assert.equal(coverWrite(db, book.id).cover_version, 1)

  /* the version moved, and a write that names none is still applied: the client
     that predates the field cannot be forced to read before it writes */
  const second = await putCover(app, cookie, book.id, TINY_PNG)
  assert.equal(second.statusCode, 200)
  assert.equal((second.json() as { book: BookDetail }).book.coverVersion, 2)

  await app.close()
})
