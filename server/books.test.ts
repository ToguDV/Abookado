import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import sharp from 'sharp'
import { COVER_WIDTHS, type BookDetail, type UploadBookResponse } from '../shared/books.ts'
import { buildApp } from './app.ts'
import { createSession } from './auth/session-store.ts'
import { upsertOwner } from './auth/service.ts'
import { loadConfig, type Config } from './config.ts'
import { openDatabase, type Db } from './db.ts'
import { COVER_MAX_EDGE } from './import/cover.ts'
import { capStoredCovers } from './catalogue/backfill.ts'
import { ORPHAN_MIN_AGE_MS, findOrphans, reclaimable } from './catalogue/orphans.ts'
import { insertBook } from './catalogue/repository.ts'
import {
  bookRelativePath,
  coverRelativePath,
  createStorage,
  removeFiles,
} from './catalogue/storage.ts'
import { buildAzw3, buildCompressedPdf, buildEpub, buildPdf, coverImage, TINY_GIF, TINY_PNG } from './test/fixtures.ts'

const USERNAME = 'owner'
const PASSWORD = 'correct-horse-battery'
const dirs: string[] = []

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function setup(overrides: Partial<Config> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'library-books-'))
  dirs.push(dir)

  const db = openDatabase(':memory:')
  const config = loadConfig({
    databasePath: ':memory:',
    dataDir: dir,
    cookieSecure: false,
    sessionTtlMs: 60_000,
    maxUploadBytes: 5 * 1024 * 1024,
    ...overrides,
  })
  upsertOwner(db, USERNAME, PASSWORD)

  const app = buildApp({ db, config })
  const { token } = createSession(db, 1, config.sessionTtlMs)

  return { app, db, dir, config, cookie: `library_session=${token}` }
}

function upload(
  app: ReturnType<typeof buildApp>,
  cookie: string,
  filename: string,
  data: Buffer,
  contentType = 'application/octet-stream',
) {
  const boundary = '----library-test-boundary'
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: ${contentType}\r\n\r\n`,
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)

  return app.inject({
    method: 'POST',
    url: '/api/books',
    headers: {
      cookie,
      'content-type': `multipart/form-data; boundary=${boundary}`,
    },
    payload: Buffer.concat([head, data, tail]),
  })
}

function list(app: ReturnType<typeof buildApp>, cookie: string) {
  return app.inject({ method: 'GET', url: '/api/books', headers: { cookie } })
}

function bookRow(db: Db, id: number) {
  return db.prepare('select path, cover_path from book where id = ?').get(id) as {
    path: string
    cover_path: string | null
  }
}

/** The owner's image goes in as one multipart file part, the way the app sends it. */
function coverRequest(
  app: ReturnType<typeof buildApp>,
  cookie: string,
  id: number,
  data: Buffer,
  filename = 'cover.gif',
  contentType = 'image/gif',
) {
  const boundary = '----library-cover-boundary'
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="cover"; filename="${filename}"\r\n` +
      `Content-Type: ${contentType}\r\n\r\n`,
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)

  return app.inject({
    method: 'PUT',
    url: `/api/books/${id}/cover`,
    headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([head, data, tail]),
  })
}

function coverRow(db: Db, id: number) {
  return db
    .prepare(
      `select cover_path, custom_cover_path, cover_version from book where id = ?`,
    )
    .get(id) as { cover_path: string | null; custom_cover_path: string | null; cover_version: number }
}

type Statement = ReturnType<Db['prepare']>

/**
 * A db whose next statement matching `when` runs `before` first — the owner's
 * upload landing while a maintenance pass waits on the disk.
 */
function dbWith(db: Db, when: (sql: string) => boolean, before: () => void): Db {
  let fired = false
  return new Proxy(db, {
    get(target, property) {
      const value = Reflect.get(target, property, target)
      if (property !== 'prepare') return typeof value === 'function' ? value.bind(target) : value

      return (sql: string): Statement => {
        const statement = target.prepare(sql)
        if (fired || !when(sql)) return statement

        return {
          run: (...args: unknown[]) => {
            fired = true
            before()
            return (statement.run as (...values: unknown[]) => unknown)(...args)
          },
        } as unknown as Statement
      }
    },
  }) as Db
}

test('imports an EPUB: metadata, subjects, cover and the file itself', async () => {
  const { app, db, dir, cookie } = setup()
  const epub = buildEpub({
    title: 'The Emigrants',
    authors: ['W. G. Sebald', 'Michael Hulse'],
    subjects: ['Fiction', 'Memory'],
    language: 'de',
  })

  const response = await upload(app, cookie, 'emigrants.epub', epub)
  assert.equal(response.statusCode, 201)

  const { book, duplicate } = response.json() as UploadBookResponse
  assert.equal(duplicate, false)
  assert.equal(book.title, 'The Emigrants')
  assert.deepEqual(book.authors, ['W. G. Sebald', 'Michael Hulse'])
  assert.deepEqual(book.subjects, ['Fiction', 'Memory'])
  assert.equal(book.language, 'de')
  assert.equal(book.format, 'epub')
  assert.equal(book.size, epub.length)
  assert.equal(book.hasCover, true)
  assert.equal(book.needsReview, false)
  assert.equal(book.originalName, 'emigrants.epub')

  const row = bookRow(db, book.id)
  assert.match(row.path, /^books\/[0-9a-f]{2}\/[0-9a-f]{64}\.epub$/)
  assert.ok(existsSync(join(dir, row.path)))
  assert.ok(row.cover_path)
  assert.ok(readFileSync(join(dir, row.cover_path)).equals(TINY_PNG))

  const cover = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/cover`,
    headers: { cookie },
  })
  assert.equal(cover.statusCode, 200)
  assert.equal(cover.headers['content-type'], 'image/png')
  /* the route picks the policy and the instance's hook must not overwrite it */
  assert.equal(cover.headers['cache-control'], 'private, max-age=86400')
  assert.ok(cover.rawPayload.equals(TINY_PNG))

  const notModified = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/cover`,
    headers: { cookie, 'if-none-match': cover.headers.etag as string },
  })
  assert.equal(notModified.statusCode, 304)
  /* A 304 carries its policy too. RFC 9111 lets the revalidation's `Cache-Control`
     replace the stored one, so a `304` with only `etag` has the instance's hook fill
     `no-store` — evicting the jacket the ETag exists to keep, one revalidation at a
     time (ADR-0020). The tag and the policy are one answer, on both branches. */
  assert.equal(notModified.headers['cache-control'], cover.headers['cache-control'])

  /* `If-None-Match` is the HTTP comparison, not string equality: weak tags, lists
     and `*` match; a stale tag still sends the jacket (ADR-0044). */
  const etag = cover.headers.etag as string
  for (const ifNoneMatch of [`W/${etag}`, `"other", ${etag}`, '*']) {
    const matched = await app.inject({
      method: 'GET',
      url: `/api/books/${book.id}/cover`,
      headers: { cookie, 'if-none-match': ifNoneMatch },
    })
    assert.equal(matched.statusCode, 304, ifNoneMatch)
    assert.equal(matched.rawPayload.length, 0, ifNoneMatch)
  }
  const staleTag = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/cover`,
    headers: { cookie, 'if-none-match': '"stale"' },
  })
  assert.equal(staleTag.statusCode, 200, 'a stale validator still sends the jacket')

  await app.close()
})

/**
 * The rungs a client may ask for (ADR-0053). The bytes on the wire are what a
 * box paints, so what matters is the width, the type and — because the shelf and
 * the drawer ask for different rungs of the same jacket — that the versioned
 * `ETag` never answers for a body the client does not hold.
 */
test('the cover route renders the ladder and refuses any other width', async () => {
  const { app, cookie } = setup()
  /* inside the cap: the stored jacket keeps its own bytes and its own type */
  const epub = buildEpub({ title: 'Renditions', coverData: await coverImage(800, 1200) })

  const imported = await upload(app, cookie, 'renditions.epub', epub)
  assert.equal(imported.statusCode, 201)
  const { book } = imported.json() as UploadBookResponse

  const full = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/cover`,
    headers: { cookie },
  })
  assert.equal(full.statusCode, 200)
  /* the stored jacket, untouched: no wider client has to ask for a rung */
  assert.equal(full.headers['content-type'], 'image/png')

  const tags = new Map<number, string>()
  for (const width of COVER_WIDTHS) {
    const rendition = await app.inject({
      method: 'GET',
      url: `/api/books/${book.id}/cover?w=${width}`,
      headers: { cookie },
    })
    assert.equal(rendition.statusCode, 200, `?w=${width}`)
    assert.equal(rendition.headers['content-type'], 'image/jpeg')
    assert.equal((await sharp(rendition.rawPayload).metadata()).width, width)
    tags.set(width, rendition.headers.etag as string)
  }

  /* one jacket, one version, one body per rung: a `304` answered with another
     rung's tag would leave the wrong picture in the browser's cache */
  assert.equal(new Set([full.headers.etag as string, ...tags.values()]).size, COVER_WIDTHS.length + 1)

  const smallest = COVER_WIDTHS[0]
  const stale = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/cover?w=${smallest}`,
    headers: { cookie, 'if-none-match': full.headers.etag as string },
  })
  assert.equal(stale.statusCode, 200, 'the stored file is not the rendition')

  const fresh = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/cover?w=${smallest}`,
    headers: { cookie, 'if-none-match': tags.get(smallest) as string },
  })
  assert.equal(fresh.statusCode, 304)
  /* a rendition revalidates under the same policy as the jacket it derives from:
     the `?w=` branch answers its `304` from the one place the tag is written */
  assert.equal(fresh.headers['cache-control'], 'private, max-age=86400')

  for (const width of ['200', '100', '449', '192.5', 'wide']) {
    const refused = await app.inject({
      method: 'GET',
      url: `/api/books/${book.id}/cover?w=${width}`,
      headers: { cookie },
    })
    assert.equal(refused.statusCode, 400, `?w=${width}`)
    assert.deepEqual(refused.json(), { error: 'invalid_request' })
  }

  await app.close()
})

test('finds an EPUB 2 cover declared by file name in another directory', async () => {
  const { app, cookie } = setup()
  const epub = buildEpub({
    title: 'Declared By Name',
    authors: ['A'],
    coverViaMeta: true,
    coverMetaContent: 'cover.png',
    coverFile: 'Images/cover.png',
  })

  const response = await upload(app, cookie, 'declared.epub', epub)
  assert.equal(response.statusCode, 201)
  assert.equal((response.json() as UploadBookResponse).book.hasCover, true)
  await app.close()
})

test('the owner may put their own image on a book, and take it back off', async () => {
  const { app, db, dir, cookie } = setup()
  const uploaded = (
    await upload(app, cookie, 'jacket.epub', buildEpub({ title: 'Jacket', authors: ['A'] }))
  ).json() as UploadBookResponse
  const id = uploaded.book.id
  assert.equal(uploaded.book.hasCover, true)
  assert.equal(uploaded.book.coverVersion, 0)
  assert.equal(uploaded.book.coverCustom, false)

  const imported = coverRow(db, id)
  assert.ok(imported.cover_path)

  const original = await app.inject({
    method: 'GET',
    url: `/api/books/${id}/cover`,
    headers: { cookie },
  })

  const own = await coverRequest(app, cookie, id, TINY_GIF)
  assert.equal(own.statusCode, 200)

  const covered = (own.json() as { book: BookDetail }).book
  assert.equal(covered.hasCover, true)
  assert.equal(covered.coverCustom, true)
  assert.equal(covered.coverVersion, 1)

  const row = coverRow(db, id)
  assert.ok(row.custom_cover_path)
  assert.ok(existsSync(join(dir, row.custom_cover_path)))
  /* the imported jacket is still on disk: removing the image restores it */
  assert.ok(existsSync(join(dir, imported.cover_path)))

  const served = await app.inject({
    method: 'GET',
    url: `/api/books/${id}/cover`,
    headers: { cookie },
  })
  assert.equal(served.statusCode, 200)
  assert.equal(served.headers['content-type'], 'image/gif')
  assert.ok(served.rawPayload.equals(TINY_GIF))
  assert.match(String(served.headers.etag), /-cover-1"$/)

  /* the imported jacket's tag is not a hit: the image under this id changed */
  const stale = await app.inject({
    method: 'GET',
    url: `/api/books/${id}/cover`,
    headers: { cookie, 'if-none-match': original.headers.etag as string },
  })
  assert.equal(stale.statusCode, 200)

  /* replacing it bumps the version and takes the image it replaced with it */
  const replaced = await coverRequest(app, cookie, id, TINY_PNG, 'cover.png', 'image/png')
  assert.equal(replaced.statusCode, 200)
  assert.equal((replaced.json() as { book: BookDetail }).book.coverVersion, 2)
  assert.equal(existsSync(join(dir, row.custom_cover_path)), false)

  const second = coverRow(db, id)
  assert.ok(second.custom_cover_path)
  assert.notEqual(second.custom_cover_path, row.custom_cover_path)
  assert.ok(existsSync(join(dir, second.custom_cover_path)))

  const removed = await app.inject({
    method: 'DELETE',
    url: `/api/books/${id}/cover`,
    headers: { cookie },
  })
  assert.equal(removed.statusCode, 200)

  const restored = (removed.json() as { book: BookDetail }).book
  assert.equal(restored.hasCover, true)
  assert.equal(restored.coverCustom, false)
  assert.equal(restored.coverVersion, 3)
  assert.equal(existsSync(join(dir, second.custom_cover_path)), false)

  const file = await app.inject({
    method: 'GET',
    url: `/api/books/${id}/cover`,
    headers: { cookie },
  })
  assert.equal(file.statusCode, 200)
  assert.ok(file.rawPayload.equals(TINY_PNG))

  /* removing what is not there is the state asked for, not another version */
  const again = await app.inject({
    method: 'DELETE',
    url: `/api/books/${id}/cover`,
    headers: { cookie },
  })
  assert.equal(again.statusCode, 200)
  assert.equal((again.json() as { book: BookDetail }).book.coverVersion, 3)
  await app.close()
})

test('a jacket is capped on the way in, so the shelf never scales it down', async () => {
  const { app, db, dir, cookie } = setup()
  /* an EPUB may carry a megapixel jacket; the library stores a paintable one */
  const big = await coverImage(2100, 2756)
  const epub = buildEpub({ title: 'Oversized', authors: ['A'], coverData: big })

  const response = await upload(app, cookie, 'oversized.epub', epub)
  assert.equal(response.statusCode, 201)

  const book = (response.json() as UploadBookResponse).book
  assert.equal(book.hasCover, true)

  const row = bookRow(db, book.id)
  assert.ok(row.cover_path)
  assert.match(row.cover_path, /\.jpg$/, 'the re-encoded jacket is a JPEG on disk')

  const stored = readFileSync(join(dir, row.cover_path))
  assert.ok(stored.length < big.length)
  const { width, height, format } = await sharp(stored).metadata()
  assert.equal(format, 'jpeg')
  assert.equal(Math.max(width ?? 0, height ?? 0), COVER_MAX_EDGE)

  const served = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/cover`,
    headers: { cookie },
  })
  assert.equal(served.statusCode, 200)
  assert.equal(served.headers['content-type'], 'image/jpeg')
  assert.ok(served.rawPayload.equals(stored))
  await app.close()
})

test("the owner's own picture is capped by the same rule", async () => {
  const { app, db, dir, cookie } = setup()
  const uploaded = (
    await upload(app, cookie, 'own.epub', buildEpub({ title: 'Own', authors: ['A'], cover: false }))
  ).json() as UploadBookResponse
  const id = uploaded.book.id

  const big = await coverImage(2000, 3000)
  const own = await coverRequest(app, cookie, id, big, 'cover.png', 'image/png')
  assert.equal(own.statusCode, 200)
  assert.equal((own.json() as { book: BookDetail }).book.coverCustom, true)

  const row = coverRow(db, id)
  assert.ok(row.custom_cover_path)
  assert.match(row.custom_cover_path, /\.jpg$/)

  const stored = readFileSync(join(dir, row.custom_cover_path))
  assert.ok(stored.length < big.length)
  const metadata = await sharp(stored).metadata()
  assert.equal(Math.max(metadata.width ?? 0, metadata.height ?? 0), COVER_MAX_EDGE)

  const served = await app.inject({
    method: 'GET',
    url: `/api/books/${id}/cover`,
    headers: { cookie },
  })
  assert.equal(served.headers['content-type'], 'image/jpeg')
  assert.ok(served.rawPayload.equals(stored))
  await app.close()
})

test('a shelf imported before the cap is fixed in one pass', async () => {
  const { app, db, dir, cookie } = setup()
  const uploaded = (
    await upload(app, cookie, 'legacy.epub', buildEpub({ title: 'Legacy', authors: ['A'] }))
  ).json() as UploadBookResponse
  const id = uploaded.book.id
  const before = coverRow(db, id)
  assert.ok(before.cover_path)

  /* the state a library imported before ADR-0052 is in: the publisher's file,
     untouched, at the path the row already names */
  const big = await coverImage(2100, 2756)
  writeFileSync(join(dir, before.cover_path), big)

  const dry = await capStoredCovers({ db, storage: createStorage(dir), dryRun: true })
  assert.equal(dry.capped, 1)
  assert.ok(readFileSync(join(dir, before.cover_path)).equals(big), 'a dry run writes nothing')
  assert.equal(coverRow(db, id).cover_version, before.cover_version)

  const report = await capStoredCovers({ db, storage: createStorage(dir) })
  assert.equal(report.capped, 1)
  assert.equal(report.untouched, 0)

  const after = coverRow(db, id)
  assert.ok(after.cover_path)
  assert.match(after.cover_path, /\.jpg$/, 'a capped jacket is re-encoded')
  assert.equal(after.cover_version, before.cover_version + 1, 'the version moves with the pixels')
  assert.equal(existsSync(join(dir, before.cover_path)), false, 'the old file is gone')

  const metadata = await sharp(readFileSync(join(dir, after.cover_path))).metadata()
  assert.equal(Math.max(metadata.width ?? 0, metadata.height ?? 0), COVER_MAX_EDGE)

  const served = await app.inject({
    method: 'GET',
    url: `/api/books/${id}/cover`,
    headers: { cookie },
  })
  assert.equal(served.statusCode, 200)
  assert.equal(served.headers['content-type'], 'image/jpeg')

  /* running it again is the same library, and says so */
  const again = await capStoredCovers({ db, storage: createStorage(dir) })
  assert.equal(again.capped, 0)
  assert.equal(again.untouched, 1)
  assert.equal(coverRow(db, id).cover_version, after.cover_version)
  await app.close()
})

test('a jacket uploaded while the cap runs is not reverted', async () => {
  const { app, db, dir, cookie } = setup()
  const uploaded = (
    await upload(app, cookie, 'late.epub', buildEpub({ title: 'Late', authors: ['A'] }))
  ).json() as UploadBookResponse
  const id = uploaded.book.id
  const bookHash = db.prepare('select hash from book where id = ?').get(id) as { hash: string }

  /* The state the pass exists for, in the shape that makes the race dangerous:
     an uncapped jacket at the path the row names, already a JPEG, so the capped
     bytes are rewritten *over* a live file rather than beside it. */
  const big = await sharp(await coverImage(2100, 2756)).jpeg().toBuffer()
  const cappedPath = coverRelativePath(bookHash.hash, 'jpg')
  writeFileSync(join(dir, cappedPath), big)
  db.prepare('update book set cover_path = ?, cover_mime = ? where id = ?').run(
    cappedPath,
    'image/jpeg',
    id,
  )
  const before = coverRow(db, id)

  /* the owner uploads a new jacket between the pass reading the row and writing
     it: the route points the row at the new file and bumps the version */
  const ownerPath = `covers/${bookHash.hash}-0000000000000000.gif`
  writeFileSync(join(dir, ownerPath), TINY_GIF)

  const racing = dbWith(
    db,
    (sql) => sql.includes('cover_path is ?'),
    () => {
      db.prepare(
        `update book
            set custom_cover_path = ?, custom_cover_mime = 'image/gif',
                cover_version = cover_version + 1
          where id = ?`,
      ).run(ownerPath, id)
    },
  )

  const report = await capStoredCovers({ db: racing, storage: createStorage(dir) })
  assert.equal(report.skipped, 1, 'the row moved, so the pass left it alone')
  assert.equal(report.capped, 0)
  assert.deepEqual(report.leftovers, [])

  const after = coverRow(db, id)
  assert.equal(after.custom_cover_path, ownerPath, "the owner's jacket is what the row names")
  assert.equal(after.cover_path, cappedPath, 'the book keeps its own cover')
  assert.equal(after.cover_version, before.cover_version + 1, 'only the upload moved the version')

  /* the file the row still names is capped in place: same picture, inside the
     cap, never deleted by the pass that declined to point the row at it */
  const capped = await sharp(readFileSync(join(dir, cappedPath))).metadata()
  assert.equal(Math.max(capped.width ?? 0, capped.height ?? 0), COVER_MAX_EDGE)

  const served = await app.inject({
    method: 'GET',
    url: `/api/books/${id}/cover`,
    headers: { cookie },
  })
  assert.equal(served.statusCode, 200)
  assert.ok(served.rawPayload.equals(TINY_GIF))
  await app.close()
})

test('a file the volume refuses to remove is reported, not swallowed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-unlink-'))
  dirs.push(dir)
  const storage = createStorage(dir)

  /* a directory where a file is expected: unlink answers EISDIR, which is the
     shape of every failure that is not ENOENT — EACCES after a restore, EROFS
     after a volume remounts read-only */
  mkdirSync(join(dir, 'covers', 'stubborn.jpg'), { recursive: true })

  const failures = await removeFiles(storage, [
    'covers/stubborn.jpg',
    'covers/already-gone.jpg',
    null,
  ])

  assert.deepEqual(
    failures.map((failure) => failure.path),
    ['covers/stubborn.jpg'],
    'a missing file is success; a refused one is not',
  )
  assert.notEqual(failures[0].code, 'ENOENT')
})

test('the gc pass lists the blobs no row names', async () => {
  const { app, db, dir, cookie } = setup()
  const uploaded = (
    await upload(app, cookie, 'kept.epub', buildEpub({ title: 'Kept', authors: ['A'] }))
  ).json() as UploadBookResponse
  const row = bookRow(db, uploaded.book.id)
  assert.ok(row.cover_path)

  /* the shape an interrupted delete leaves: the row is gone, the bytes are not */
  const orphan = bookRelativePath('e'.repeat(64), 'epub')
  mkdirSync(dirname(join(dir, orphan)), { recursive: true })
  writeFileSync(join(dir, orphan), Buffer.alloc(4096, 0x20))

  const report = await findOrphans({ db, storage: createStorage(dir) })
  assert.equal(report.scanned, 3, 'the book, its cover and the orphan')
  assert.deepEqual(report.orphans.map((blob) => blob.path), [orphan])
  assert.equal(report.bytes, 4096)

  /* an import renames before it inserts, so a blob this fresh is not deleted */
  assert.equal(reclaimable(report.orphans[0]), false)
  const old = new Date(Date.now() - 2 * ORPHAN_MIN_AGE_MS)
  utimesSync(join(dir, orphan), old, old)
  const later = await findOrphans({ db, storage: createStorage(dir) })
  assert.equal(reclaimable(later.orphans[0]), true)
  await app.close()
})

test('a book the file left bare gets a jacket from the owner', async () => {
  const { app, cookie } = setup()
  const uploaded = (
    await upload(app, cookie, 'bare.epub', buildEpub({ title: 'Bare', authors: ['A'], cover: false }))
  ).json() as UploadBookResponse
  const id = uploaded.book.id
  assert.equal(uploaded.book.hasCover, false)

  const own = await coverRequest(app, cookie, id, TINY_GIF)
  assert.equal(own.statusCode, 200)
  assert.equal((own.json() as { book: BookDetail }).book.hasCover, true)

  const removed = await app.inject({
    method: 'DELETE',
    url: `/api/books/${id}/cover`,
    headers: { cookie },
  })
  assert.equal(removed.statusCode, 200)

  const bare = (removed.json() as { book: BookDetail }).book
  assert.equal(bare.hasCover, false)
  assert.equal(bare.coverCustom, false)

  const none = await app.inject({
    method: 'GET',
    url: `/api/books/${id}/cover`,
    headers: { cookie },
  })
  assert.equal(none.statusCode, 404)
  await app.close()
})

test('a cover must be an image, and under its own ceiling', async () => {
  const { app, cookie } = setup({ maxCoverBytes: 1024 })
  const uploaded = (
    await upload(app, cookie, 'ceiling.epub', buildEpub({ title: 'Ceiling', authors: ['A'] }))
  ).json() as UploadBookResponse
  const id = uploaded.book.id

  /* the declared type and the name say nothing: the bytes decide */
  const text = await coverRequest(
    app,
    cookie,
    id,
    Buffer.from('not an image at all, honest'),
    'cover.png',
    'image/png',
  )
  assert.equal(text.statusCode, 415)
  assert.equal((text.json() as { error: string }).error, 'unsupported_image')

  const big = Buffer.concat([TINY_GIF.subarray(0, 6), Buffer.alloc(2048, 0x20)])
  const huge = await coverRequest(app, cookie, id, big)
  assert.equal(huge.statusCode, 413)

  /* neither attempt left the imported jacket behind: the book is untouched */
  const cover = await app.inject({
    method: 'GET',
    url: `/api/books/${id}/cover`,
    headers: { cookie },
  })
  assert.equal(cover.statusCode, 200)
  assert.ok(cover.rawPayload.equals(TINY_PNG))
  await app.close()
})

test('the same bytes are not imported twice', async () => {
  const { app, cookie } = setup()
  const epub = buildEpub({ title: 'One Copy', authors: ['A. Writer'] })

  const first = await upload(app, cookie, 'one.epub', epub)
  const second = await upload(app, cookie, 'one-again.epub', epub)

  assert.equal(first.statusCode, 201)
  assert.equal(second.statusCode, 200)
  const body = second.json() as UploadBookResponse
  assert.equal(body.duplicate, true)
  assert.equal((first.json() as UploadBookResponse).book.id, body.book.id)

  const books = (await list(app, cookie)).json() as { books: BookDetail[] }
  assert.equal(books.books.length, 1)
  await app.close()
})

/**
 * The upload renames its bytes onto a content-addressed path before it inserts
 * the row, so the same file posted twice — two tabs, a client retrying a slow
 * upload — names one path. What a request may delete when its own insert fails
 * is therefore not a question about its own files (ADR-0075).
 */
test('a failed insert leaves the bytes a committed row already owns', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-upload-race-'))
  dirs.push(dir)

  const epub = buildEpub({ title: 'Same Bytes', authors: ['A'] })
  const hash = createHash('sha256').update(epub).digest('hex')
  const path = bookRelativePath(hash, 'epub')
  const coverPath = coverRelativePath(hash, 'png')

  const db = openDatabase(':memory:')
  const config = loadConfig({
    databasePath: ':memory:',
    dataDir: dir,
    cookieSecure: false,
    sessionTtlMs: 60_000,
  })
  upsertOwner(db, USERNAME, PASSWORD)
  const { token } = createSession(db, 1, config.sessionTtlMs)

  /* The other request commits the same book between this one's rename and its
     own insert — then this one's transaction fails on a volume with no room
     left. `before` runs outside it, the way a second request's insert does. */
  let committed = false
  const racing = new Proxy(db, {
    get(target, property) {
      const value = Reflect.get(target, property, target)
      if (typeof value !== 'function') return value
      if (property !== 'transaction') return value.bind(target)

      return (_insert: unknown) => {
        const failing = target.transaction(() => {
          throw Object.assign(new Error('database or disk is full'), { code: 'SQLITE_FULL' })
        })
        return (...args: never[]) => {
          if (!committed) {
            committed = true
            insertBook(db, {
              title: 'Committed First',
              authors: [],
              format: 'epub',
              path,
              size: epub.length,
              hash,
              originalName: 'first.epub',
              language: null,
              coverPath,
              coverMime: 'image/png',
              titleSource: 'filename',
              subjects: [],
              genres: [],
            })
          }
          return (failing as (...values: never[]) => unknown)(...args)
        }
      }
    },
  }) as Db

  const app = buildApp({ db: racing, config })
  const response = await upload(app, `library_session=${token}`, 'same.epub', epub)

  assert.equal(response.statusCode, 200)
  const { book, duplicate } = response.json() as UploadBookResponse
  assert.equal(duplicate, true)
  assert.equal(book.title, 'Committed First')

  /* the bytes are the committed row's, and the retry did not take them away */
  assert.ok(existsSync(join(dir, path)))
  assert.ok(existsSync(join(dir, coverPath)))

  const file = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/file`,
    headers: { cookie: `library_session=${token}` },
  })
  assert.equal(file.statusCode, 200, 'the dedupe answered for a book that still has its file')
  assert.ok(file.rawPayload.equals(epub))
  await app.close()
})

test('deleting a book never unlinks bytes a re-import committed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-delete-race-'))
  dirs.push(dir)

  const bytes = Buffer.from('the book bytes')
  const hash = createHash('sha256').update(bytes).digest('hex')
  const path = bookRelativePath(hash, 'epub')
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), bytes)

  const db = openDatabase(':memory:')
  const config = loadConfig({
    databasePath: ':memory:',
    dataDir: dir,
    cookieSecure: false,
    sessionTtlMs: 60_000,
  })
  upsertOwner(db, USERNAME, PASSWORD)
  const { token } = createSession(db, 1, config.sessionTtlMs)

  const first = insertBook(db, {
    title: 'Again',
    authors: [],
    format: 'epub',
    path,
    size: bytes.length,
    hash,
    originalName: 'again.epub',
    language: null,
    coverPath: null,
    coverMime: null,
    titleSource: 'file',
    subjects: [],
    genres: [],
  })

  /* A second POST of the same bytes commits its row immediately after the
     delete's transaction returns, while the delete's cleanup is still pending. */
  let reimported = false
  const racing = new Proxy(db, {
    get(target, property) {
      const value = Reflect.get(target, property, target)
      if (typeof value !== 'function') return value
      if (property !== 'transaction') return value.bind(target)

      return (fn: (...args: never[]) => unknown) => {
        const run = target.transaction(fn)
        return (...args: never[]) => {
          const result = (run as (...values: never[]) => unknown)(...args)
          if (!reimported) {
            reimported = true
            insertBook(db, {
              title: 'Again (re-import)',
              authors: [],
              format: 'epub',
              path,
              size: bytes.length,
              hash,
              originalName: 'again.epub',
              language: null,
              coverPath: null,
              coverMime: null,
              titleSource: 'file',
              subjects: [],
              genres: [],
            })
          }
          return result
        }
      }
    },
  }) as Db

  const app = buildApp({ db: racing, config })
  const cookie = `library_session=${token}`
  const response = await app.inject({
    method: 'DELETE',
    url: `/api/books/${first.id}`,
    headers: { cookie },
  })
  assert.equal(response.statusCode, 204)

  const rows = db.prepare('select id, path from book').all() as Array<{ id: number; path: string }>
  assert.equal(rows.length, 1, 'the re-imported row exists')
  assert.equal(rows[0].path, path)
  assert.ok(existsSync(join(dir, path)), 'the re-imported row still has its bytes')

  const file = await app.inject({
    method: 'GET',
    url: `/api/books/${rows[0].id}/file`,
    headers: { cookie },
  })
  assert.equal(file.statusCode, 200)
  assert.ok(file.rawPayload.equals(bytes))
  await app.close()
})

test('a file without metadata keeps a title from its name and asks for review', async () => {
  const { app, cookie } = setup()

  const response = await upload(app, cookie, 'Some_Book.v2.epub', buildEpub({ cover: false }))
  assert.equal(response.statusCode, 201)

  const { book } = response.json() as UploadBookResponse
  assert.equal(book.title, 'Some Book v2')
  assert.deepEqual(book.authors, [])
  assert.deepEqual(book.subjects, [])
  assert.equal(book.hasCover, false)
  assert.equal(book.needsReview, true)
  await app.close()
})

test('reads a PDF Info dictionary, including UTF-16BE titles', async () => {
  const { app, cookie } = setup()

  const plain = await upload(
    app,
    cookie,
    'sicp.pdf',
    buildPdf({ title: 'Structure and Interpretation', author: 'Harold Abelson' }),
  )
  assert.equal(plain.statusCode, 201)
  const plainBook = (plain.json() as UploadBookResponse).book
  assert.equal(plainBook.title, 'Structure and Interpretation')
  assert.deepEqual(plainBook.authors, ['Harold Abelson'])
  assert.equal(plainBook.format, 'pdf')
  assert.equal(plainBook.needsReview, false)

  const unicode = await upload(
    app,
    cookie,
    'grammar.pdf',
    buildPdf({ title: 'English Grammar in Use', unicodeTitle: true }),
  )
  assert.equal(unicode.statusCode, 201)
  assert.equal((unicode.json() as UploadBookResponse).book.title, 'English Grammar in Use')
  await app.close()
})

test('reads a PDF whose Info dictionary lives inside a compressed object stream', async () => {
  const { app, cookie } = setup()

  const response = await upload(
    app,
    cookie,
    'compressed.pdf',
    buildCompressedPdf({ title: 'The Pragmatic Programmer', author: 'Andrew Hunt' }),
  )
  assert.equal(response.statusCode, 201)

  const { book } = response.json() as UploadBookResponse
  assert.equal(book.title, 'The Pragmatic Programmer')
  assert.deepEqual(book.authors, ['Andrew Hunt'])
  assert.equal(book.format, 'pdf')
  assert.equal(book.needsReview, false)

  /* the literal path is untouched: an uncompressable Info object still reads */
  const plain = await upload(
    app,
    cookie,
    'plain.pdf',
    buildPdf({ title: 'Uncompressed Title', author: 'Grace Hopper' }),
  )
  const plainBook = (plain.json() as UploadBookResponse).book
  assert.equal(plainBook.title, 'Uncompressed Title')
  assert.deepEqual(plainBook.authors, ['Grace Hopper'])
  assert.equal(plainBook.needsReview, false)
  await app.close()
})

test('prefers the object-stream Info dict over an XMP packet that disagrees', async () => {
  const { app, cookie } = setup()

  const response = await upload(
    app,
    cookie,
    'both.pdf',
    buildCompressedPdf({
      title: 'Edited In Acrobat',
      author: 'A Human',
      xmpTitle: 'Written At Creation',
    }),
  )
  assert.equal(response.statusCode, 201)

  const { book } = response.json() as UploadBookResponse
  assert.equal(book.title, 'Edited In Acrobat')
  assert.deepEqual(book.authors, ['A Human'])
  assert.equal(book.needsReview, false)
  await app.close()
})

test('falls back to the file name when a compressed xref is outside the whole-file window', async () => {
  const { app, cookie } = setup({ maxUploadBytes: 20 * 1024 * 1024 })
  const options = { title: 'The Pragmatic Programmer', author: 'Andrew Hunt' }

  /* the same bytes read whole carry the title: the padding is what changes the answer */
  const small = await upload(app, cookie, 'whole-window.pdf', buildCompressedPdf(options))
  const smallBook = (small.json() as UploadBookResponse).book
  assert.equal(smallBook.title, 'The Pragmatic Programmer')
  assert.equal(smallBook.needsReview, false)

  /*
   * A 6 MB comment in front of the cross-reference stream keeps every offset in
   * the file valid and makes the file too large for one read. The compressed
   * path needs byte offsets, so it must not be attempted on the two windows:
   * the answer is the file name, not whatever sits at a shifted offset.
   */
  const padded = buildCompressedPdf({ ...options, padBytes: 6 * 1024 * 1024 })
  assert.ok(padded.length > 6 * 1024 * 1024)

  const response = await upload(app, cookie, 'two-window.pdf', padded)
  assert.equal(response.statusCode, 201)

  const { book } = response.json() as UploadBookResponse
  assert.equal(book.title, 'two-window')
  assert.deepEqual(book.authors, [])
  assert.equal(book.needsReview, true)
  await app.close()
})

test('falls back to XMP when the PDF has no Info dictionary', async () => {
  const { app, cookie } = setup()

  const response = await upload(app, cookie, 'xmp.pdf', buildPdf({ info: false, xmp: true }))
  assert.equal(response.statusCode, 201)

  const { book } = response.json() as UploadBookResponse
  assert.equal(book.title, 'XMP Title')
  assert.deepEqual(book.authors, ['Ada Lovelace'])
  assert.deepEqual(book.subjects, ['Computing', 'Mathematics'])
  assert.equal(book.language, 'en')
  await app.close()
})

test('reads AZW3 title, authors and subjects from the EXTH block', async () => {
  const { app, cookie } = setup()

  const response = await upload(
    app,
    cookie,
    'kafka.azw3',
    buildAzw3({ title: 'The Trial', authors: ['Franz Kafka'], subjects: ['Fiction'] }),
  )
  assert.equal(response.statusCode, 201)

  const { book } = response.json() as UploadBookResponse
  assert.equal(book.title, 'The Trial')
  assert.deepEqual(book.authors, ['Franz Kafka'])
  assert.deepEqual(book.subjects, ['Fiction'])
  assert.equal(book.format, 'azw3')
  await app.close()
})

test('rejects a file that is none of the three formats', async () => {
  const { app, cookie } = setup()

  const response = await upload(app, cookie, 'notes.txt', Buffer.from('just some text'))
  assert.equal(response.statusCode, 415)
  assert.deepEqual(response.json(), { error: 'unsupported_format' })
  await app.close()
})

test('rejects a file over the configured size limit', async () => {
  const { app, cookie } = setup({ maxUploadBytes: 512 })

  const response = await upload(app, cookie, 'big.pdf', Buffer.alloc(4096, 0x20))
  assert.equal(response.statusCode, 413)
  assert.deepEqual(response.json(), { error: 'file_too_large' })
  await app.close()
})

test('rejects a POST that is not multipart', async () => {
  const { app, cookie } = setup()

  const response = await app.inject({
    method: 'POST',
    url: '/api/books',
    headers: { cookie },
    payload: { title: 'JSON is not a file' },
  })
  assert.equal(response.statusCode, 400)
  assert.deepEqual(response.json(), { error: 'invalid_request' })
  await app.close()
})

test('lists books newest first, with subjects and review flags', async () => {
  const { app, cookie } = setup()

  await upload(app, cookie, 'first.epub', buildEpub({ title: 'First', authors: ['One'] }))
  await upload(app, cookie, 'second.epub', buildEpub({ title: 'Second', authors: ['Two'], subjects: ['Essays'] }))

  const response = await list(app, cookie)
  assert.equal(response.statusCode, 200)

  const { books } = response.json() as { books: BookDetail[] }
  assert.deepEqual(
    books.map((book) => book.title),
    ['Second', 'First'],
  )
  assert.deepEqual(books[0].subjects, ['Essays'])
  assert.equal(books[1].subjects.length, 0)
  await app.close()
})

test('the list carries the reading position, so a shelf needs one request', async () => {
  const { app, cookie } = setup()
  const uploaded = (await upload(app, cookie, 'shelf.epub', buildEpub({ title: 'Shelf', authors: ['One'] })))
    .json() as UploadBookResponse

  let { books } = (await list(app, cookie)).json() as { books: BookDetail[] }
  assert.equal(books[0].progress, null)
  assert.equal(books[0].lastReadAt, null)

  const saved = await app.inject({
    method: 'PUT',
    url: `/api/books/${uploaded.book.id}/progress`,
    headers: { cookie },
    payload: { cfi: 'epubcfi(/6/4!/2/2)', fraction: 0.42, section: 1 },
  })
  assert.equal(saved.statusCode, 200)

  ;({ books } = (await list(app, cookie)).json() as { books: BookDetail[] })
  assert.equal(books[0].progress, 0.42)
  assert.equal(typeof books[0].lastReadAt, 'number')
  await app.close()
})

test('edits title, author and subjects, and re-derives needsReview', async () => {
  const { app, cookie } = setup()
  const uploaded = (await upload(app, cookie, 'unknown.epub', buildEpub())).json() as UploadBookResponse
  assert.equal(uploaded.book.needsReview, true)

  const patched = await app.inject({
    method: 'PATCH',
    url: `/api/books/${uploaded.book.id}`,
    headers: { cookie },
    payload: {
      title: 'A Real Title',
      authors: ['A Real Author', 'A Second Author'],
      subjects: ['Essays', 'Essays', 'Nature'],
    },
  })
  assert.equal(patched.statusCode, 200)

  const book = (patched.json() as { book: BookDetail }).book
  assert.equal(book.title, 'A Real Title')
  assert.deepEqual(book.authors, ['A Real Author', 'A Second Author'])
  assert.deepEqual(book.subjects, ['Essays', 'Nature'])
  assert.equal(book.needsReview, false)

  const cleared = await app.inject({
    method: 'PATCH',
    url: `/api/books/${uploaded.book.id}`,
    headers: { cookie },
    payload: { authors: [] },
  })
  assert.equal(cleared.statusCode, 200)
  const clearedBook = (cleared.json() as { book: BookDetail }).book
  assert.deepEqual(clearedBook.authors, [])
  assert.equal(clearedBook.needsReview, true)

  const invalid = await app.inject({
    method: 'PATCH',
    url: `/api/books/${uploaded.book.id}`,
    headers: { cookie },
    payload: { title: '   ' },
  })
  assert.equal(invalid.statusCode, 400)

  const missing = await app.inject({
    method: 'PATCH',
    url: '/api/books/999',
    headers: { cookie },
    payload: { title: 'Nowhere' },
  })
  assert.equal(missing.statusCode, 404)
  await app.close()
})

test('deleting a book removes its bytes, cover, subjects and rows', async () => {
  const { app, db, dir, cookie } = setup()
  const uploaded = (await upload(app, cookie, 'gone.epub', buildEpub({ title: 'Gone', authors: ['A'] })))
    .json() as UploadBookResponse
  const row = bookRow(db, uploaded.book.id)
  assert.ok(row.cover_path)

  /* the owner's image is a file of this book too, and goes with it */
  assert.equal((await coverRequest(app, cookie, uploaded.book.id, TINY_GIF)).statusCode, 200)
  const custom = coverRow(db, uploaded.book.id).custom_cover_path
  assert.ok(custom)
  assert.ok(existsSync(join(dir, custom)))

  const response = await app.inject({
    method: 'DELETE',
    url: `/api/books/${uploaded.book.id}`,
    headers: { cookie },
  })
  assert.equal(response.statusCode, 204)
  assert.equal(existsSync(join(dir, row.path)), false)
  assert.equal(existsSync(join(dir, row.cover_path)), false)
  assert.equal(existsSync(join(dir, custom)), false)

  const tags = db.prepare('select count(*) as count from tag').get() as { count: number }
  assert.equal(tags.count, 0)

  const detail = await app.inject({
    method: 'GET',
    url: `/api/books/${uploaded.book.id}`,
    headers: { cookie },
  })
  assert.equal(detail.statusCode, 404)

  const again = await app.inject({
    method: 'DELETE',
    url: `/api/books/${uploaded.book.id}`,
    headers: { cookie },
  })
  assert.equal(again.statusCode, 404)
  await app.close()
})

test('never trusts the client file name as a path', async () => {
  const { app, db, dir, cookie } = setup()
  const response = await upload(
    app,
    cookie,
    '../../etc/passwd.epub',
    buildEpub({ title: 'Traversal', authors: ['A'] }),
  )
  assert.equal(response.statusCode, 201)

  const { book } = response.json() as UploadBookResponse
  assert.equal(book.originalName, 'passwd.epub')

  const row = bookRow(db, book.id)
  assert.ok(existsSync(join(dir, row.path)))
  assert.equal(existsSync(join(dir, '..', 'etc', 'passwd.epub')), false)
  await app.close()
})

test('a zip that claims to be EPUB but has no OPF still imports', async () => {
  const { app, cookie } = setup()
  const broken = buildEpub({ opf: '' })

  const response = await upload(app, cookie, 'Broken_Book.epub', broken)
  assert.equal(response.statusCode, 201)

  const { book } = response.json() as UploadBookResponse
  assert.equal(book.title, 'Broken Book')
  assert.equal(book.hasCover, false)
  assert.equal(book.needsReview, true)
  await app.close()
})

test('every catalogue route requires a session', async () => {
  const { app } = setup()
  const requests = [
    { method: 'GET' as const, url: '/api/books' },
    { method: 'GET' as const, url: '/api/books/1' },
    { method: 'GET' as const, url: '/api/books/1/cover' },
    { method: 'POST' as const, url: '/api/books' },
    { method: 'PATCH' as const, url: '/api/books/1', payload: { title: 'x' } },
    { method: 'DELETE' as const, url: '/api/books/1' },
    { method: 'PUT' as const, url: '/api/books/1/cover' },
    { method: 'DELETE' as const, url: '/api/books/1/cover' },
  ]

  for (const request of requests) {
    const response = await app.inject(request)
    assert.equal(response.statusCode, 401, `${request.method} ${request.url}`)
  }
  await app.close()
})

test('serves the imported file whole, by range and with an entity tag', async () => {
  const { app, cookie } = setup()
  const epub = buildEpub({ title: 'The File Route', authors: ['A. Writer'], subjects: ['Tests'] })
  const uploaded = await upload(app, cookie, 'file-route.epub', epub)
  const { book } = uploaded.json() as UploadBookResponse

  const whole = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/file`,
    headers: { cookie },
  })
  assert.equal(whole.statusCode, 200)
  assert.equal(whole.headers['content-type'], 'application/epub+zip')
  assert.equal(whole.headers['content-length'], String(epub.length))
  assert.equal(whole.headers['accept-ranges'], 'bytes')
  assert.match(whole.headers.etag as string, /^"[0-9a-f]{64}"$/)
  assert.match(whole.headers['content-disposition'] as string, /^inline; filename="file-route.epub"/)
  assert.ok(whole.rawPayload.equals(epub))

  const etag = whole.headers.etag as string

  const notModified = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/file`,
    headers: { cookie, 'if-none-match': etag },
  })
  assert.equal(notModified.statusCode, 304)
  assert.equal(notModified.headers.etag, etag)

  const firstTen = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/file`,
    headers: { cookie, range: 'bytes=0-9' },
  })
  assert.equal(firstTen.statusCode, 206)
  assert.equal(firstTen.headers['content-range'], `bytes 0-9/${epub.length}`)
  assert.equal(firstTen.headers['content-length'], '10')
  assert.ok(firstTen.rawPayload.equals(epub.subarray(0, 10)))

  /* a client that offers gzip must still get ten bytes of the book, not ten octets
     of a re-encoded stream with a `Content-Range` counted in uncoded ones */
  const compressedRange = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/file`,
    headers: { cookie, range: 'bytes=0-9', 'accept-encoding': 'gzip' },
  })
  assert.equal(compressedRange.statusCode, 206)
  assert.equal(compressedRange.headers['content-encoding'], undefined)
  assert.equal(compressedRange.headers['content-range'], `bytes 0-9/${epub.length}`)
  assert.ok(compressedRange.rawPayload.equals(epub.subarray(0, 10)))

  const openEnded = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/file`,
    headers: { cookie, range: 'bytes=10-' },
  })
  assert.equal(openEnded.statusCode, 206)
  assert.equal(openEnded.headers['content-range'], `bytes 10-${epub.length - 1}/${epub.length}`)
  assert.ok(openEnded.rawPayload.equals(epub.subarray(10)))

  const suffix = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/file`,
    headers: { cookie, range: 'bytes=-16' },
  })
  assert.equal(suffix.statusCode, 206)
  assert.equal(suffix.headers['content-range'], `bytes ${epub.length - 16}-${epub.length - 1}/${epub.length}`)
  assert.ok(suffix.rawPayload.equals(epub.subarray(-16)))

  const pastTheEnd = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/file`,
    headers: { cookie, range: `bytes=${epub.length}-` },
  })
  assert.equal(pastTheEnd.statusCode, 416)
  assert.equal(pastTheEnd.headers['content-range'], `bytes */${epub.length}`)

  /* a stale validator means the client's partial copy is not the current file */
  const staleIfRange = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/file`,
    headers: { cookie, range: 'bytes=0-9', 'if-range': '"not-the-file"' },
  })
  assert.equal(staleIfRange.statusCode, 200)
  assert.ok(staleIfRange.rawPayload.equals(epub))

  /* multi-range is not implemented: sending the whole file is a valid answer */
  const multiRange = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/file`,
    headers: { cookie, range: 'bytes=0-9,20-29' },
  })
  assert.equal(multiRange.statusCode, 200)
  assert.ok(multiRange.rawPayload.equals(epub))

  const download = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/file?download=1`,
    headers: { cookie },
  })
  assert.equal(download.statusCode, 200)
  assert.match(download.headers['content-disposition'] as string, /^attachment;/)

  const anonymous = await app.inject({ method: 'GET', url: `/api/books/${book.id}/file` })
  assert.equal(anonymous.statusCode, 401)

  const missing = await app.inject({
    method: 'GET',
    url: '/api/books/9999/file',
    headers: { cookie },
  })
  assert.equal(missing.statusCode, 404)

  await app.close()
})

test('a weak If-Range validator gets the whole file', async () => {
  const { app, cookie } = setup()
  const epub = buildEpub({ title: 'Weak Range', authors: ['A. Writer'] })
  const uploaded = await upload(app, cookie, 'weak-range.epub', epub)
  const { book } = uploaded.json() as UploadBookResponse

  const whole = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/file`,
    headers: { cookie },
  })
  assert.equal(whole.statusCode, 200)
  const etag = whole.headers.etag as string

  const weak = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/file`,
    headers: { cookie, range: 'bytes=0-9', 'if-range': `W/${etag}` },
  })
  assert.equal(weak.statusCode, 200)
  assert.equal(weak.headers['content-range'], undefined)
  assert.ok(weak.rawPayload.equals(epub))
  await app.close()
})

test('a missing file on disk answers 404 instead of a broken stream', async () => {
  const { app, db, cookie, dir } = setup()
  const epub = buildEpub({ title: 'Vanishing File', authors: ['A. Writer'] })
  const uploaded = await upload(app, cookie, 'vanishing.epub', epub)
  const { book } = uploaded.json() as UploadBookResponse
  const row = bookRow(db, book.id)

  /* remove the bytes but keep the row: the route must not 500 */
  rmSync(join(dir, row.path), { force: true })

  const response = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/file`,
    headers: { cookie },
  })
  assert.equal(response.statusCode, 404)
  await app.close()
})

test('derives genres from the file subjects, on the response and on the detail', async () => {
  const { app, cookie } = setup()
  const epub = buildEpub({
    title: 'A Wizard of Earthsea',
    authors: ['Ursula K. Le Guin'],
    subjects: ['Fiction / Fantasy'],
  })

  const response = await upload(app, cookie, 'earthsea.epub', epub)
  assert.equal(response.statusCode, 201)

  const { book } = response.json() as UploadBookResponse
  assert.deepEqual(book.genres, ['fiction', 'fantasy'])

  const detail = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}`,
    headers: { cookie },
  })
  assert.equal(detail.statusCode, 200)
  assert.deepEqual((detail.json() as { book: BookDetail }).book.genres, ['fiction', 'fantasy'])
  await app.close()
})

test('the import keeps every subject as the file wrote it', async () => {
  const { app, cookie } = setup()
  const subjects = ['Fiction / Fantasy', 'Space Opera', 'Essays']

  const response = await upload(
    app,
    cookie,
    'subjects.epub',
    buildEpub({ title: 'Subjects Stay Text', authors: ['A'], subjects }),
  )
  assert.equal(response.statusCode, 201)

  const { book } = response.json() as UploadBookResponse
  /* the free text survives verbatim: no segment is renamed to a genre */
  assert.deepEqual([...book.subjects].sort(), [...subjects].sort())
  assert.equal(book.subjects.includes('Fiction / Fantasy'), true)
  assert.equal(book.subjects.includes('Space Opera'), true)

  /* while the closed set is derived beside it, never instead of it */
  assert.deepEqual(book.genres, ['fiction', 'fantasy', 'science-fiction'])
  await app.close()
})

test('a patch of one tag kind never wipes the other', async () => {
  const { app, cookie } = setup()
  const uploaded = (
    await upload(app, cookie, 'tags.epub', buildEpub({ title: 'Tags', authors: ['A'], subjects: ['Essays'] }))
  ).json() as UploadBookResponse
  const url = `/api/books/${uploaded.book.id}`
  assert.deepEqual(uploaded.book.genres, [])

  const genresOnly = await app.inject({
    method: 'PATCH',
    url,
    headers: { cookie },
    payload: { genres: ['poetry'] },
  })
  assert.equal(genresOnly.statusCode, 200)
  const afterGenre = (genresOnly.json() as { book: BookDetail }).book
  assert.deepEqual(afterGenre.genres, ['poetry'])
  assert.deepEqual(afterGenre.subjects, ['Essays'])

  const detail = await app.inject({ method: 'GET', url, headers: { cookie } })
  assert.deepEqual((detail.json() as { book: BookDetail }).book.genres, ['poetry'])

  let { books } = (await list(app, cookie)).json() as { books: BookDetail[] }
  assert.deepEqual(books[0].genres, ['poetry'])
  assert.deepEqual(books[0].subjects, ['Essays'])

  const subjectsOnly = await app.inject({
    method: 'PATCH',
    url,
    headers: { cookie },
    payload: { subjects: ['Letters', 'Diaries'] },
  })
  assert.equal(subjectsOnly.statusCode, 200)
  const afterSubjects = (subjectsOnly.json() as { book: BookDetail }).book
  assert.deepEqual(afterSubjects.genres, ['poetry'], 'a subjects patch wiped the genres')
  assert.deepEqual([...afterSubjects.subjects].sort(), ['Diaries', 'Letters'])

  ;({ books } = (await list(app, cookie)).json() as { books: BookDetail[] })
  assert.deepEqual(books[0].genres, ['poetry'])
  assert.deepEqual([...books[0].subjects].sort(), ['Diaries', 'Letters'])
  await app.close()
})

test('a genre patch replaces the set in GENRES order and keeps the subjects', async () => {
  const { app, cookie } = setup()
  const uploaded = (
    await upload(app, cookie, 'genres.epub', buildEpub({ title: 'Genres', authors: ['A'], subjects: ['Essays'] }))
  ).json() as UploadBookResponse
  const url = `/api/books/${uploaded.book.id}`

  const patched = await app.inject({
    method: 'PATCH',
    url,
    headers: { cookie },
    payload: { genres: ['history', 'biography'] },
  })
  assert.equal(patched.statusCode, 200)

  const book = (patched.json() as { book: BookDetail }).book
  assert.deepEqual(book.genres, ['biography', 'history'])
  assert.deepEqual(book.subjects, ['Essays'])

  const cleared = await app.inject({
    method: 'PATCH',
    url,
    headers: { cookie },
    payload: { genres: [] },
  })
  assert.equal(cleared.statusCode, 200)
  const clearedBook = (cleared.json() as { book: BookDetail }).book
  assert.deepEqual(clearedBook.genres, [])
  assert.deepEqual(clearedBook.subjects, ['Essays'])
  await app.close()
})

test('an unknown or repeated genre is rejected, and the book is untouched', async () => {
  const { app, cookie } = setup()
  const uploaded = (
    await upload(app, cookie, 'invalid.epub', buildEpub({ title: 'Invalid', authors: ['A'], subjects: ['Essays'] }))
  ).json() as UploadBookResponse
  const url = `/api/books/${uploaded.book.id}`

  const unknown = await app.inject({
    method: 'PATCH',
    url,
    headers: { cookie },
    payload: { genres: ['western'] },
  })
  assert.equal(unknown.statusCode, 400)
  assert.deepEqual(unknown.json(), { error: 'invalid_request' })

  const repeated = await app.inject({
    method: 'PATCH',
    url,
    headers: { cookie },
    payload: { genres: ['poetry', 'poetry'] },
  })
  assert.equal(repeated.statusCode, 400)
  assert.deepEqual(repeated.json(), { error: 'invalid_request' })

  const detail = await app.inject({ method: 'GET', url, headers: { cookie } })
  const book = (detail.json() as { book: BookDetail }).book
  assert.deepEqual(book.genres, [])
  assert.deepEqual(book.subjects, ['Essays'])
  await app.close()
})

test('deleting a book leaves no genre tag orphaned', async () => {
  const { app, db, cookie } = setup()
  const classified = (
    await upload(app, cookie, 'classified.epub', buildEpub({ title: 'Classified', authors: ['A'], subjects: ['Poetry'] }))
  ).json() as UploadBookResponse
  const plain = (
    await upload(app, cookie, 'unclassified.epub', buildEpub({ title: 'Unclassified', authors: ['B'] }))
  ).json() as UploadBookResponse
  assert.deepEqual(classified.book.genres, ['poetry'])
  assert.deepEqual(plain.book.genres, [])

  const genreTags = () =>
    (db.prepare("select count(*) as count from tag where kind = 'genre'").get() as { count: number })
      .count
  const genreLinks = () =>
    (
      db
        .prepare(
          `select count(*) as count
             from book_tag bt
             join tag t on t.id = bt.tag_id
            where t.kind = 'genre'`,
        )
        .get() as { count: number }
    ).count

  assert.equal(genreTags(), 1)
  assert.equal(genreLinks(), 1)

  const deleted = await app.inject({
    method: 'DELETE',
    url: `/api/books/${classified.book.id}`,
    headers: { cookie },
  })
  assert.equal(deleted.statusCode, 204)
  assert.equal(genreTags(), 0)
  assert.equal(genreLinks(), 0)

  const survivor = await app.inject({
    method: 'GET',
    url: `/api/books/${plain.book.id}`,
    headers: { cookie },
  })
  assert.equal(survivor.statusCode, 200)
  assert.deepEqual((survivor.json() as { book: BookDetail }).book.genres, [])
  await app.close()
})
