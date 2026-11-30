import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { UploadBookResponse } from '../shared/books.ts'
import type {
  AnnotationListResponse,
  AnnotationResponse,
  ProgressResponse,
} from '../shared/reader.ts'
import { buildApp } from './app.ts'
import { createSession } from './auth/session-store.ts'
import { upsertOwner } from './auth/service.ts'
import { loadConfig } from './config.ts'
import { openDatabase } from './db.ts'
import { buildEpub } from './test/fixtures.ts'

/**
 * Two devices on one book (ADR-0040). The rest of the reader suite writes with
 * one session, which cannot show a merge policy: a capture-time guard that only
 * orders one writer's replays, and a hard delete that erases the only record
 * that an id is gone, both look correct until a second device is offline.
 *
 * Every test below replays two sessions' writes *out of order* — a queue
 * flushing late, on top of what the other device did first — and then asserts
 * one final set, not the order the requests happened to arrive in.
 */

const USERNAME = 'owner'
const PASSWORD = 'correct-horse-battery'
const dirs: string[] = []

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'library-merge-'))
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
  /* one owner, two devices: two sessions, exactly as two browsers hold them */
  const a = createSession(db, 1, config.sessionTtlMs).token
  const b = createSession(db, 1, config.sessionTtlMs).token

  return { app, db, cookieA: `library_session=${a}`, cookieB: `library_session=${b}` }
}

type App = ReturnType<typeof buildApp>

async function addBook(app: App, cookie: string, title: string) {
  const boundary = '----library-merge-boundary'
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${title}.epub"\r\n` +
      `Content-Type: application/octet-stream\r\n\r\n`,
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)

  const response = await app.inject({
    method: 'POST',
    url: '/api/books',
    headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([head, buildEpub({ title, authors: ['A. Writer'] }), tail]),
  })
  assert.equal(response.statusCode, 201)
  return (response.json() as UploadBookResponse).book
}

const cfiOne = 'epubcfi(/6/4!/4/2,/1:0,/1:16)'
const cfiTwo = 'epubcfi(/6/4!/4/6,/2:1,/2:11)'
const cfiBookmark = 'epubcfi(/6/8!/4/2)'

function post(app: App, cookie: string, bookId: number, body: object) {
  return app.inject({
    method: 'POST',
    url: `/api/books/${bookId}/annotations`,
    headers: { cookie },
    payload: body,
  })
}

function remove(app: App, cookie: string, bookId: number, id: string, deletedAt?: number) {
  const query = deletedAt === undefined ? '' : `?deletedAt=${deletedAt}`
  return app.inject({
    method: 'DELETE',
    url: `/api/books/${bookId}/annotations/${id}${query}`,
    headers: { cookie },
  })
}

async function listed(app: App, cookie: string, bookId: number) {
  const response = await app.inject({
    method: 'GET',
    url: `/api/books/${bookId}/annotations`,
    headers: { cookie },
  })
  assert.equal(response.statusCode, 200)
  return (response.json() as AnnotationListResponse).annotations
}

function put(app: App, cookie: string, bookId: number, payload: Record<string, unknown>) {
  return app.inject({
    method: 'PUT',
    url: `/api/books/${bookId}/progress`,
    headers: { cookie },
    payload,
  })
}

async function readProgress(app: App, cookie: string, bookId: number) {
  const response = await app.inject({
    method: 'GET',
    url: `/api/books/${bookId}/progress`,
    headers: { cookie },
  })
  assert.equal(response.statusCode, 200)
  return (response.json() as ProgressResponse).progress
}

/* The done-when of the backlog item: two devices offline on one book, both
 * queues flushed afterwards, and one set on either side. */
test('two devices offline on one book converge on one set and one position', async () => {
  const { app, cookieA, cookieB } = setup()
  const book = await addBook(app, cookieA, 'Shared Book')

  /* both devices opened the book before the network went away */
  assert.deepEqual(await listed(app, cookieA, book.id), [])
  assert.deepEqual(await listed(app, cookieB, book.id), [])
  assert.equal(await readProgress(app, cookieB, book.id), null)

  const base = Date.now() - 60_000
  const highlightOnA = randomUUID()
  const noteOnB = randomUUID()

  /* B's queue flushed first: its highlight, its position ... */
  assert.equal(
    (await post(app, cookieB, book.id, { id: noteOnB, kind: 'note', cfi: cfiTwo, createdAt: base + 2_000 }))
      .statusCode,
    201,
  )
  const newer = await put(app, cookieB, book.id, {
    cfi: cfiTwo,
    fraction: 0.75,
    section: 5,
    updatedAt: base + 2_000,
  })
  assert.equal(newer.statusCode, 200)

  /* ... then A's, which captured the older position while it was offline */
  assert.equal(
    (await post(app, cookieA, book.id, { id: highlightOnA, kind: 'highlight', cfi: cfiOne, createdAt: base + 1_000 }))
      .statusCode,
    201,
  )
  const loser = await put(app, cookieA, book.id, {
    cfi: cfiOne,
    fraction: 0.25,
    section: 1,
    updatedAt: base + 1_000,
  })
  assert.equal(loser.statusCode, 200)

  /* the annotation set is a union: neither device's highlight was lost */
  assert.deepEqual(
    (await listed(app, cookieA, book.id)).map((annotation) => annotation.id),
    [noteOnB, highlightOnA],
  )
  assert.deepEqual(await listed(app, cookieB, book.id), await listed(app, cookieA, book.id))

  /* the position is the newer capture, and the refused write answered with the
   * stored row: that is what the losing device adopts (ADR-0040) */
  const refused = loser.json() as ProgressResponse
  assert.equal(refused.applied, false)
  assert.equal(refused.progress?.cfi, cfiTwo)
  assert.equal(refused.progress?.fraction, 0.75)
  assert.equal(refused.progress?.section, 5)
  assert.deepEqual(await readProgress(app, cookieB, book.id), await readProgress(app, cookieA, book.id))

  await app.close()
})

test('a replayed create cannot resurrect what another device deleted', async () => {
  const { app, cookieA, cookieB } = setup()
  const book = await addBook(app, cookieA, 'Deleted Book')
  const base = Date.now() - 60_000
  const id = randomUUID()
  const queued = { id, kind: 'highlight' as const, cfi: cfiOne, createdAt: base + 1_000 }

  /* A's create landed, but only its answer was lost, so the entry stays queued */
  assert.equal((await post(app, cookieA, book.id, queued)).statusCode, 201)
  /* B deletes the highlight while A is offline, and stamps when it did so */
  assert.equal((await remove(app, cookieB, book.id, id, base + 2_000)).statusCode, 204)
  assert.deepEqual(await listed(app, cookieB, book.id), [])

  /* A reconnects and replays the queue: the tombstone is newer, so the id stays
   * deleted and the client is told instead of being shown a row */
  const replay = await post(app, cookieA, book.id, queued)
  assert.equal(replay.statusCode, 409)
  assert.deepEqual(replay.json(), { error: 'deleted' })
  assert.deepEqual(await listed(app, cookieA, book.id), [])

  assert.deepEqual(await listed(app, cookieB, book.id), [])

  /* a create captured *after* the delete is the same owner saying yes again */
  const revived = await post(app, cookieA, book.id, { ...queued, createdAt: base + 3_000 })
  assert.equal(revived.statusCode, 201)
  assert.equal((revived.json() as AnnotationResponse).annotation.id, id)
  assert.equal((await listed(app, cookieB, book.id)).length, 1)

  /* and an older replay arrives too late to overwrite the revival */
  const stale = await post(app, cookieA, book.id, queued)
  assert.equal(stale.statusCode, 200)
  assert.equal((stale.json() as AnnotationResponse).annotation.createdAt, base + 3_000)
  assert.equal((await listed(app, cookieB, book.id)).length, 1)

  await app.close()
})

test('a flush replayed twice is still one row, and a delete replayed twice is still gone', async () => {
  const { app, cookieA, cookieB } = setup()
  const book = await addBook(app, cookieA, 'Replay Book')
  const base = Date.now() - 60_000
  const id = randomUUID()
  const body = { id, kind: 'highlight' as const, cfi: cfiOne, createdAt: base }

  const first = await post(app, cookieA, book.id, body)
  assert.equal(first.statusCode, 201)
  const stored = (first.json() as AnnotationResponse).annotation

  const repeated = await post(app, cookieA, book.id, body)
  assert.equal(repeated.statusCode, 200)
  assert.deepEqual((repeated.json() as AnnotationResponse).annotation, stored)
  assert.equal((await listed(app, cookieB, book.id)).length, 1)

  /* the delete goes out twice, because the first answer was lost too */
  assert.equal((await remove(app, cookieA, book.id, id, base + 1_000)).statusCode, 204)
  assert.equal((await remove(app, cookieA, book.id, id, base + 1_000)).statusCode, 204)
  /* an earlier stamp does not shorten the veto, a later one only extends it */
  assert.equal((await remove(app, cookieA, book.id, id, base + 500)).statusCode, 204)
  assert.deepEqual(await listed(app, cookieB, book.id), [])

  /* The stamp the three deletes above left behind is base + 1_000, and this
   * asserts it rather than restating it: a create captured between the earlier
   * replay and the stored stamp is still a replay of what the delete hid. Let
   * the older stamp shorten the tombstone and this create revives the row. */
  const mid = await post(app, cookieA, book.id, { ...body, createdAt: base + 750 })
  assert.equal(mid.statusCode, 409, 'the replayed delete did not weaken the veto')
  assert.deepEqual(await listed(app, cookieB, book.id), [])

  /* the two queues in one flush: the create and the removal of the same id end
   * absent, whichever device sent which */
  const other = randomUUID()
  assert.equal((await post(app, cookieB, book.id, { id: other, kind: 'bookmark', cfi: cfiBookmark })).statusCode, 201)
  assert.equal((await remove(app, cookieA, book.id, other, base + 2_000)).statusCode, 204)
  assert.equal((await post(app, cookieB, book.id, { id: other, kind: 'bookmark', cfi: cfiBookmark })).statusCode, 409)
  assert.deepEqual(await listed(app, cookieA, book.id), [])
  assert.deepEqual(await listed(app, cookieB, book.id), [])

  /* an unknown id is a 404, not a tombstone for something that never existed */
  assert.equal((await remove(app, cookieA, book.id, randomUUID(), base)).statusCode, 404)

  await app.close()
})

test('a delete is a tombstone: unreadable, un-patchable and taken with the book', async () => {
  const { app, db, cookieA, cookieB } = setup()
  const book = await addBook(app, cookieA, 'Tombstone Book')
  const other = await addBook(app, cookieA, 'Neighbour Book')
  const base = Date.now() - 60_000
  const id = randomUUID()

  await post(app, cookieB, other.id, { id: randomUUID(), kind: 'highlight', cfi: cfiOne })
  assert.equal((await post(app, cookieA, book.id, { id, kind: 'highlight', cfi: cfiOne })).statusCode, 201)
  assert.equal((await remove(app, cookieA, book.id, id, base)).statusCode, 204)

  /* a tombstone is not an annotation: it is not listed and cannot be edited */
  const patched = await app.inject({
    method: 'PATCH',
    url: `/api/books/${book.id}/annotations/${id}`,
    headers: { cookie: cookieB },
    payload: { note: 'Written after the delete' },
  })
  assert.equal(patched.statusCode, 404)
  assert.deepEqual(await listed(app, cookieB, book.id), [])
  /* the neighbour book keeps its own row: a delete is scoped by book */
  assert.equal((await listed(app, cookieB, other.id)).length, 1)

  const row = db
    .prepare('select created_at, deleted_at from annot where id = ? and book_id = ?')
    .get(id, book.id) as { created_at: number; deleted_at: number | null } | undefined
  assert.ok(row, 'the row stays')
  /* the stamp is floored at created_at + 1, not pinned to the capture: a
   * tombstone that predates its row would be revived by the row's own create */
  assert.ok(
    (row?.deleted_at ?? 0) > (row?.created_at ?? 0),
    'the tombstone postdates the row it hides',
  )

  /* deleting the book takes the tombstones with it: the cascade still holds */
  const removedBook = await app.inject({
    method: 'DELETE',
    url: `/api/books/${book.id}`,
    headers: { cookie: cookieA },
  })
  assert.equal(removedBook.statusCode, 204)
  const left = db.prepare('select count(*) as count from annot where book_id = ?').get(book.id) as {
    count: number
  }
  assert.equal(left.count, 0)

  await app.close()
})

test('a delete captured before the row was created still beats the create', async () => {
  const { app, db, cookieA, cookieB } = setup()
  const book = await addBook(app, cookieA, 'Skew Book')
  const base = Date.now() - 60_000
  const id = randomUUID()
  /* A's clock is an hour ahead, so the row is dated after the delete B captured */
  const createdAt = base + 3_600_000
  const queued = { id, kind: 'highlight' as const, cfi: cfiOne, createdAt }

  assert.equal((await post(app, cookieA, book.id, queued)).statusCode, 201)
  assert.equal((await remove(app, cookieB, book.id, id, base)).statusCode, 204)

  const row = db
    .prepare('select created_at, deleted_at from annot where id = ? and book_id = ?')
    .get(id, book.id) as { created_at: number; deleted_at: number } | undefined
  assert.equal(row?.created_at, createdAt)
  assert.equal(
    row?.deleted_at,
    createdAt + 1,
    'the tombstone is clamped above the row, whatever the delete was captured at',
  )

  /* A replays the queue: the id must stay gone, on both devices */
  const replay = await post(app, cookieA, book.id, queued)
  assert.equal(replay.statusCode, 409)
  assert.deepEqual(replay.json(), { error: 'deleted' })
  assert.deepEqual(await listed(app, cookieA, book.id), [])
  assert.deepEqual(await listed(app, cookieB, book.id), [])

  await app.close()
})

test('a delete capture time is clamped and validated like every other capture', async () => {
  const { app, db, cookieA } = setup()
  const book = await addBook(app, cookieA, 'Clock Book')
  const now = Date.now()
  const id = randomUUID()
  await post(app, cookieA, book.id, { id, kind: 'highlight', cfi: cfiOne })

  /* a device a year ahead is clamped to the skew the server allows, exactly as
   * a position and a create are */
  const before = Date.now()
  assert.equal((await remove(app, cookieA, book.id, id, now + 365 * 86_400_000)).statusCode, 204)
  const after = Date.now()

  /* The clamp has to be visible in the row, or the next assertion cannot see
   * it: stored verbatim, the tombstone would be a year out and refuse every
   * real create for that year, while a create captured "now" still gets a 409
   * either way. The server's clock is inside [before, after], so a stamp clamped
   * to it lands in that window plus the 24 h skew — and nothing else does. */
  const { deleted_at: deletedAt } = db
    .prepare('select deleted_at from annot where id = ? and book_id = ?')
    .get(id, book.id) as { deleted_at: number }
  assert.ok(
    deletedAt >= before + 86_400_000 && deletedAt <= after + 86_400_000,
    `the tombstone must be clamped to the server clock + 24 h, got ${deletedAt - before} ms ahead`,
  )

  const late = await post(app, cookieA, book.id, { id, kind: 'highlight', cfi: cfiOne, createdAt: now })
  assert.equal(late.statusCode, 409, 'the clamp still leaves the tombstone ahead of a real clock')

  /* an empty capture is "absent", exactly as a create body's `null` is: the
   * schema carries `null` in the union so Ajv coerces it instead of rejecting
   * it (and so a real `null` in a body is not turned into 0, the epoch) */
  const empty = await app.inject({
    method: 'DELETE',
    url: `/api/books/${book.id}/annotations/${randomUUID()}?deletedAt=`,
    headers: { cookie: cookieA },
  })
  assert.equal(empty.statusCode, 404, 'an empty capture means now, not a bad value')

  for (const value of ['later', -1, 4_102_444_800_001, 1.5]) {
    const response = await app.inject({
      method: 'DELETE',
      url: `/api/books/${book.id}/annotations/${randomUUID()}?deletedAt=${value}`,
      headers: { cookie: cookieA },
    })
    assert.equal(response.statusCode, 400, String(value))
  }

  await app.close()
})
