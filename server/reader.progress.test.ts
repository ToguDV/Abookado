import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { UploadBookResponse } from '../shared/books.ts'
import type { ProgressResponse } from '../shared/reader.ts'
import { buildApp } from './app.ts'
import { createSession } from './auth/session-store.ts'
import { upsertOwner } from './auth/service.ts'
import { loadConfig } from './config.ts'
import { openDatabase } from './db.ts'
import { buildEpub } from './test/fixtures.ts'

const USERNAME = 'owner'
const PASSWORD = 'correct-horse-battery'
const dirs: string[] = []

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'library-progress-'))
  dirs.push(dir)

  const db = openDatabase(':memory:')
  const config = loadConfig({
    databasePath: ':memory:',
    dataDir: dir,
    cookieSecure: false,
    sessionTtlMs: 60_000,
    maxUploadBytes: 5 * 1024 * 1024,
  })
  upsertOwner(db, USERNAME, PASSWORD)

  const app = buildApp({ db, config })
  const { token } = createSession(db, 1, config.sessionTtlMs)

  return { app, db, cookie: `library_session=${token}` }
}

function upload(app: ReturnType<typeof buildApp>, cookie: string, filename: string, data: Buffer) {
  const boundary = '----library-progress-boundary'
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
      `Content-Type: application/octet-stream\r\n\r\n`,
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)

  return app.inject({
    method: 'POST',
    url: '/api/books',
    headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([head, data, tail]),
  })
}

async function addBook(app: ReturnType<typeof buildApp>, cookie: string, title: string) {
  const response = await upload(
    app,
    cookie,
    `${title}.epub`,
    buildEpub({ title, authors: ['A. Writer'] }),
  )
  assert.equal(response.statusCode, 201)
  return (response.json() as UploadBookResponse).book
}

const cfi = 'epubcfi(/6/4!/4/2,/1:0,/1:16)'

async function put(
  app: ReturnType<typeof buildApp>,
  cookie: string,
  bookId: number,
  payload: Record<string, unknown>,
) {
  const response = await app.inject({
    method: 'PUT',
    url: `/api/books/${bookId}/progress`,
    headers: { cookie },
    payload,
  })
  assert.equal(response.statusCode, 200, response.body)
  return response.json() as ProgressResponse
}

test('a newer capture time wins and an older one is refused with the stored row', async () => {
  const { app, cookie } = setup()
  const book = await addBook(app, cookie, 'Ordered Book')

  const newer = await put(app, cookie, book.id, {
    cfi,
    fraction: 0.6,
    section: 4,
    updatedAt: 1_700_000_000_000,
  })
  assert.equal(newer.applied, true)
  assert.equal(newer.progress?.cfi, cfi)
  assert.equal(newer.progress?.fraction, 0.6)
  /* the capture is on the wire, so another device can order itself against it */
  assert.equal(newer.progress?.capturedAt, 1_700_000_000_000)

  const loaded = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/progress`,
    headers: { cookie },
  })
  assert.equal((loaded.json() as ProgressResponse).progress?.capturedAt, 1_700_000_000_000)

  const older = await put(app, cookie, book.id, {
    cfi: 'epubcfi(/6/2!/4/2)',
    fraction: 0.1,
    section: 0,
    updatedAt: 1_700_000_000_000 - 1,
  })
  assert.equal(older.applied, false)
  assert.equal(older.progress?.cfi, cfi)
  assert.equal(older.progress?.fraction, 0.6)
  assert.equal(older.progress?.section, 4)

  /* the same capture time is not newer either */
  const equal = await put(app, cookie, book.id, {
    cfi: 'epubcfi(/6/2!/4/2)',
    fraction: 0.1,
    section: 0,
    updatedAt: 1_700_000_000_000,
  })
  assert.equal(equal.applied, false)
  assert.equal(equal.progress?.fraction, 0.6)

  await app.close()
})

test('a legacy row accepts the first forward-guarded write', async () => {
  const { app, db, cookie } = setup()
  const book = await addBook(app, cookie, 'Legacy Book')

  /* what `main` wrote: a server timestamp and no capture time */
  db.prepare(
    `insert into progress (book_id, cfi, fraction, section, updated_at)
     values (?, ?, ?, ?, ?)`,
  ).run(book.id, 'epubcfi(/6/2!/4/2)', 0.2, 1, Date.now())

  const first = await put(app, cookie, book.id, {
    cfi,
    fraction: 0.7,
    section: 5,
    updatedAt: 5,
  })
  assert.equal(first.applied, true)
  assert.equal(first.progress?.cfi, cfi)

  /* and from then on the row is guarded */
  const stale = await put(app, cookie, book.id, {
    cfi: 'epubcfi(/6/2!/4/2)',
    fraction: 0.2,
    section: 1,
    updatedAt: 4,
  })
  assert.equal(stale.applied, false)
  assert.equal(stale.progress?.cfi, cfi)

  await app.close()
})

test('concurrent captures are ordered by the strictly increasing client value', async () => {
  const { app, cookie } = setup()
  const book = await addBook(app, cookie, 'Same Millisecond Book')

  /* the client bumps its capture time by one, so two positions inside the same
   * millisecond still have an order */
  const first = await put(app, cookie, book.id, { cfi, fraction: 0.3, section: 2, updatedAt: 7 })
  assert.equal(first.applied, true)

  const second = await put(app, cookie, book.id, {
    cfi: 'epubcfi(/6/8!/4/2)',
    fraction: 0.4,
    section: 3,
    updatedAt: 8,
  })
  assert.equal(second.applied, true)
  assert.equal(second.progress?.fraction, 0.4)

  const late = await put(app, cookie, book.id, { cfi, fraction: 0.3, section: 2, updatedAt: 7 })
  assert.equal(late.applied, false)
  assert.equal(late.progress?.fraction, 0.4)

  await app.close()
})

test('a capture time far ahead of the server clock cannot freeze the column', async () => {
  const { app, cookie } = setup()
  const book = await addBook(app, cookie, 'Skewed Clock Book')

  const now = Date.now()
  /* schema-legal, ten years ahead: clamped to one day ahead when stored */
  const future = await put(app, cookie, book.id, {
    cfi,
    fraction: 0.5,
    section: 2,
    updatedAt: now + 10 * 365 * 24 * 60 * 60 * 1000,
  })
  assert.equal(future.applied, true)

  /* a write from the real clock is still refused, because the clamped value is
   * ahead of it ... */
  const realClock = await put(app, cookie, book.id, {
    cfi: 'epubcfi(/6/8!/4/2)',
    fraction: 0.9,
    section: 3,
    updatedAt: now,
  })
  assert.equal(realClock.applied, false)

  /* ... but only by the clamp, so a value just past the ceiling wins again */
  const pastCeiling = await put(app, cookie, book.id, {
    cfi: 'epubcfi(/6/8!/4/2)',
    fraction: 0.9,
    section: 3,
    updatedAt: now + 2 * 24 * 60 * 60 * 1000,
  })
  assert.equal(pastCeiling.applied, true)
  assert.equal(pastCeiling.progress?.fraction, 0.9)

  await app.close()
})

test('an absurd capture time is rejected by the schema', async () => {
  const { app, cookie } = setup()
  const book = await addBook(app, cookie, 'Absurd Book')

  for (const updatedAt of [9e15, 4_102_444_800_001, -1, 1.5]) {
    const response = await app.inject({
      method: 'PUT',
      url: `/api/books/${book.id}/progress`,
      headers: { cookie },
      payload: { cfi, fraction: 0.1, section: 0, updatedAt },
    })
    assert.equal(response.statusCode, 400, String(updatedAt))
  }

  await app.close()
})

test('a write without a capture time keeps last-write-wins', async () => {
  const { app, db, cookie } = setup()
  const book = await addBook(app, cookie, 'Old Client Book')

  const first = await put(app, cookie, book.id, { cfi, fraction: 0.1, section: 0 })
  assert.equal(first.applied, true)

  const second = await put(app, cookie, book.id, {
    cfi: 'epubcfi(/6/8!/4/2)',
    fraction: 0.8,
    section: 6,
  })
  assert.equal(second.applied, true)
  assert.equal(second.progress?.cfi, 'epubcfi(/6/8!/4/2)')
  assert.ok(second.progress?.updatedAt)

  /* an old client sends no capture time, so it stays plain last-write-wins and
   * clears the column back to "unstamped" */
  const guarded = await put(app, cookie, book.id, {
    cfi: 'epubcfi(/6/2!/4/2)',
    fraction: 0.05,
    section: 0,
    updatedAt: Date.now(),
  })
  assert.equal(guarded.applied, true)

  const oldClient = await put(app, cookie, book.id, { cfi, fraction: 0.1, section: 0 })
  assert.equal(oldClient.applied, true)
  assert.equal(oldClient.progress?.fraction, 0.1)

  const row = db
    .prepare('select captured_at from progress where book_id = ?')
    .get(book.id) as { captured_at: number | null }
  assert.equal(row.captured_at, null)

  await app.close()
})

test('progress carries its dialect: a locator round-trips, an omitted one is cfi, and a refused replay keeps the stored dialect', async () => {
  const { app, cookie } = setup()
  const book = await addBook(app, cookie, 'Two Engines Book')

  /* the Readium locator is opaque to the server: it round-trips verbatim,
   * tagged with the dialect that says how to read it */
  const locator = JSON.stringify({
    href: 'chapter-1.xhtml',
    type: 'text',
    locations: { cfi: 'epubcfi(/6/4!/4/2,/1:0,/1:16)', progression: 0.42 },
  })

  /* an older client sends no dialect: its position is a CFI, as it always was */
  const legacy = await put(app, cookie, book.id, { cfi, fraction: 0.1, section: 1, updatedAt: 1_000 })
  assert.equal(legacy.applied, true)
  assert.equal(legacy.progress?.dialect, 'cfi')

  const saved = await put(app, cookie, book.id, {
    cfi: locator,
    dialect: 'locator',
    fraction: 0.42,
    section: 1,
    updatedAt: 2_000,
  })
  assert.equal(saved.applied, true)
  assert.equal(saved.progress?.cfi, locator)
  assert.equal(saved.progress?.dialect, 'locator')

  const loaded = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/progress`,
    headers: { cookie },
  })
  assert.equal((loaded.json() as ProgressResponse).progress?.dialect, 'locator')
  assert.equal((loaded.json() as ProgressResponse).progress?.cfi, locator)

  /* a replay captured at the stored time is refused (ADR-0023), and the
   * refusal answers the stored row: the locator and its dialect both stand,
   * even though the late write claimed to be a CFI */
  const refused = await put(app, cookie, book.id, {
    cfi,
    dialect: 'cfi',
    fraction: 0.1,
    section: 0,
    updatedAt: 2_000,
  })
  assert.equal(refused.applied, false)
  assert.equal(refused.progress?.cfi, locator)
  assert.equal(refused.progress?.dialect, 'locator')

  /* a newer write that omits the dialect is a CFI write, and says so */
  const backToCfi = await put(app, cookie, book.id, {
    cfi,
    fraction: 0.9,
    section: 8,
    updatedAt: 3_000,
  })
  assert.equal(backToCfi.applied, true)
  assert.equal(backToCfi.progress?.dialect, 'cfi')

  /* anything outside the enum is a client error, not a third dialect */
  const invalid = await app.inject({
    method: 'PUT',
    url: `/api/books/${book.id}/progress`,
    headers: { cookie },
    payload: { cfi, dialect: 'epub', fraction: 0.1, section: 0 },
  })
  assert.equal(invalid.statusCode, 400)

  await app.close()
})

test('a position carries its chapter resource, and only a winning write replaces it', async () => {
  const { app, cookie } = setup()
  const book = await addBook(app, cookie, 'Chapter Resource Book')

  /* the writer names the chapter it placed the row in, in the form its own
   * engine has it — foliate a zip-root path, Readium an absolute URL. The
   * server keeps the string and never parses a book (ADR-0087). */
  const saved = await put(app, cookie, book.id, {
    cfi,
    fraction: 0.5,
    section: 2,
    href: 'OEBPS/text/chapter-3.xhtml',
    updatedAt: 1_000,
  })
  assert.equal(saved.applied, true)
  assert.equal(saved.progress?.href, 'OEBPS/text/chapter-3.xhtml')

  /* the row carries it, not only the answer to the write that set it */
  const loaded = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/progress`,
    headers: { cookie },
  })
  assert.equal(
    (loaded.json() as ProgressResponse).progress?.href,
    'OEBPS/text/chapter-3.xhtml',
  )

  /* a late capture is refused, and the stored row keeps its href: a write that
   * did not set the position does not get to name the chapter it sits in */
  const refused = await put(app, cookie, book.id, {
    cfi: 'epubcfi(/6/2!/4/2)',
    fraction: 0.1,
    section: 0,
    href: 'OEBPS/text/chapter-1.xhtml',
    updatedAt: 999,
  })
  assert.equal(refused.applied, false)
  assert.equal(refused.progress?.href, 'OEBPS/text/chapter-3.xhtml')

  /* a winning write that carries no href clears it: a stale href would name a
   * chapter the row no longer points at, and an old client's write only says
   * where it is, never which resource that is */
  const cleared = await put(app, cookie, book.id, {
    cfi: 'epubcfi(/6/8!/4/2)',
    fraction: 0.7,
    section: 4,
    updatedAt: 2_000,
  })
  assert.equal(cleared.applied, true)
  assert.equal(cleared.progress?.href, undefined)
  assert.equal(cleared.progress?.cfi, 'epubcfi(/6/8!/4/2)')

  /* and a row that never carried one keeps its absence on the wire */
  const absent = await put(app, cookie, book.id, {
    cfi,
    fraction: 0.2,
    section: 1,
    updatedAt: 3_000,
  })
  assert.equal(absent.applied, true)
  assert.equal(absent.progress?.href, undefined)

  await app.close()
})

test('a chapter resource past the column cap is a client error', async () => {
  const { app, cookie } = setup()
  const book = await addBook(app, cookie, 'Long Resource Book')

  for (const href of ['a'.repeat(2049), `${'a/'.repeat(1025)}`]) {
    const response = await app.inject({
      method: 'PUT',
      url: `/api/books/${book.id}/progress`,
      headers: { cookie },
      payload: { cfi, fraction: 0.1, section: 0, href },
    })
    assert.equal(response.statusCode, 400, `${href.length} characters`)
  }

  /* the cap itself is legal: a long zip path is still a real path */
  const atCap = await put(app, cookie, book.id, {
    cfi,
    fraction: 0.1,
    section: 0,
    href: 'a'.repeat(2048),
  })
  assert.equal(atCap.progress?.href, 'a'.repeat(2048))

  /* an empty href is no href: the schema refuses it rather than storing a
   * chapter nothing can name */
  const empty = await app.inject({
    method: 'PUT',
    url: `/api/books/${book.id}/progress`,
    headers: { cookie },
    payload: { cfi, fraction: 0.1, section: 0, href: '' },
  })
  assert.equal(empty.statusCode, 400)

  await app.close()
})

test('a position carries where inside its chapter it sits, and only a winning write replaces it', async () => {
  const { app, cookie } = setup()
  const book = await addBook(app, cookie, 'Chapter Fraction Book')

  /* the writer says how far into the chapter's own resource its page sits — the
   * one page scale the two engines measure the same way (ADR-0089) */
  const saved = await put(app, cookie, book.id, {
    cfi,
    fraction: 0.5,
    section: 18,
    href: 'OEBPS/Text/1912.xhtml',
    chapterFraction: 0.2371,
    updatedAt: 1_000,
  })
  assert.equal(saved.applied, true)
  assert.equal(saved.progress?.chapterFraction, 0.2371)

  /* the row carries it, not only the answer to the write that set it */
  const loaded = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/progress`,
    headers: { cookie },
  })
  assert.equal((loaded.json() as ProgressResponse).progress?.chapterFraction, 0.2371)

  /* a late capture is refused and the stored page stays stored: a write that did
   * not set the position does not get to place a page inside the chapter */
  const refused = await put(app, cookie, book.id, {
    cfi: 'epubcfi(/6/2!/4/2)',
    fraction: 0.1,
    section: 0,
    chapterFraction: 0.9,
    updatedAt: 999,
  })
  assert.equal(refused.applied, false)
  assert.equal(refused.progress?.chapterFraction, 0.2371)

  /* a winning write that carries none clears it: a stale page inside a chapter
   * the row has left would be believed, and a chapter's first page is a real
   * place, so absence and zero cannot be conflated */
  const cleared = await put(app, cookie, book.id, {
    cfi: 'epubcfi(/6/8!/4/2)',
    fraction: 0.7,
    section: 20,
    updatedAt: 2_000,
  })
  assert.equal(cleared.applied, true)
  assert.equal(cleared.progress?.chapterFraction, undefined)
  assert.equal(cleared.progress?.section, 20)

  /* zero is a fraction, not an absence: the chapter's first page is a place */
  const first = await put(app, cookie, book.id, {
    cfi,
    fraction: 0.2,
    section: 21,
    chapterFraction: 0,
    updatedAt: 3_000,
  })
  assert.equal(first.progress?.chapterFraction, 0)

  await app.close()
})

test('a chapter fraction outside 0–1 is a client error', async () => {
  const { app, cookie } = setup()
  const book = await addBook(app, cookie, 'Fraction Range Book')

  for (const chapterFraction of [-0.01, 1.01, 4]) {
    const response = await app.inject({
      method: 'PUT',
      url: `/api/books/${book.id}/progress`,
      headers: { cookie },
      payload: { cfi, fraction: 0.1, section: 0, chapterFraction },
    })
    assert.equal(response.statusCode, 400, `${chapterFraction}`)
  }

  /* both ends are places inside the chapter */
  for (const chapterFraction of [0, 1]) {
    const atEdge = await put(app, cookie, book.id, {
      cfi,
      fraction: 0.1,
      section: 0,
      chapterFraction,
      updatedAt: 10 + chapterFraction,
    })
    assert.equal(atEdge.progress?.chapterFraction, chapterFraction)
  }

  await app.close()
})
