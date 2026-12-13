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
import { cleanMultilineText } from './import/text.ts'
import { buildEpub } from './test/fixtures.ts'

const USERNAME = 'owner'
const PASSWORD = 'correct-horse-battery'
const dirs: string[] = []

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'library-reader-'))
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

  return { app, db, dir, cookie: `library_session=${token}` }
}

function upload(app: ReturnType<typeof buildApp>, cookie: string, filename: string, data: Buffer) {
  const boundary = '----library-reader-boundary'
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
  const response = await upload(app, cookie, `${title}.epub`, buildEpub({ title, authors: ['A. Writer'] }))
  assert.equal(response.statusCode, 201)
  return (response.json() as UploadBookResponse).book
}

const cfi = 'epubcfi(/6/4!/4/2,/1:0,/1:16)'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

test('progress round-trips, is last-write-wins and is scoped by book', async () => {
  const { app, cookie } = setup()
  const first = await addBook(app, cookie, 'First Book')
  const second = await addBook(app, cookie, 'Second Book')

  const empty = await app.inject({
    method: 'GET',
    url: `/api/books/${first.id}/progress`,
    headers: { cookie },
  })
  assert.equal(empty.statusCode, 200)
  assert.equal((empty.json() as ProgressResponse).progress, null)

  const saved = await app.inject({
    method: 'PUT',
    url: `/api/books/${first.id}/progress`,
    headers: { cookie },
    payload: { cfi, fraction: 0.42, section: 2 },
  })
  assert.equal(saved.statusCode, 200)
  let progress = (saved.json() as ProgressResponse).progress
  assert.equal(progress?.bookId, first.id)
  assert.equal(progress?.cfi, cfi)
  assert.equal(progress?.fraction, 0.42)
  assert.equal(progress?.section, 2)
  assert.ok(progress?.updatedAt)

  const overwritten = await app.inject({
    method: 'PUT',
    url: `/api/books/${first.id}/progress`,
    headers: { cookie },
    payload: { cfi: 'epubcfi(/6/8!/4/2)', fraction: 0.9, section: 3 },
  })
  progress = (overwritten.json() as ProgressResponse).progress
  assert.equal(progress?.fraction, 0.9)
  assert.equal(progress?.section, 3)

  const other = await app.inject({
    method: 'GET',
    url: `/api/books/${second.id}/progress`,
    headers: { cookie },
  })
  assert.equal((other.json() as ProgressResponse).progress, null)

  const loaded = await app.inject({
    method: 'GET',
    url: `/api/books/${first.id}/progress`,
    headers: { cookie },
  })
  assert.equal((loaded.json() as ProgressResponse).progress?.cfi, 'epubcfi(/6/8!/4/2)')

  const missing = await app.inject({
    method: 'GET',
    url: '/api/books/9999/progress',
    headers: { cookie },
  })
  assert.equal(missing.statusCode, 404)

  const missingSave = await app.inject({
    method: 'PUT',
    url: '/api/books/9999/progress',
    headers: { cookie },
    payload: { cfi, fraction: 0.1, section: 0 },
  })
  assert.equal(missingSave.statusCode, 404)

  for (const payload of [
    { cfi, fraction: 1.2, section: 0 },
    { cfi, fraction: -0.1, section: 0 },
    { cfi: '', fraction: 0.1, section: 0 },
    { cfi, fraction: 0.1, section: -1 },
    { cfi, fraction: 0.1 },
  ]) {
    const response = await app.inject({
      method: 'PUT',
      url: `/api/books/${first.id}/progress`,
      headers: { cookie },
      payload,
    })
    assert.equal(response.statusCode, 400, JSON.stringify(payload))
  }

  await app.close()
})

test('annotations are created, listed, edited and deleted per book', async () => {
  const { app, cookie } = setup()
  const book = await addBook(app, cookie, 'Annotated Book')
  const other = await addBook(app, cookie, 'Other Book')

  /* The list is newest first and a tie breaks on the id (ADR-0047), so three
   * creates stamped by the server clock can land in one millisecond and come
   * back in any order: the capture is what the assertion below orders by. */
  const base = Date.UTC(2026, 0, 1)

  const created = await app.inject({
    method: 'POST',
    url: `/api/books/${book.id}/annotations`,
    headers: { cookie },
    payload: {
      kind: 'highlight',
      cfi,
      excerpt: 'A marked passage',
      color: 'sage',
      createdAt: base,
    },
  })
  assert.equal(created.statusCode, 201)
  let annotation = (created.json() as AnnotationResponse).annotation
  assert.equal(annotation.bookId, book.id)
  assert.equal(annotation.kind, 'highlight')
  assert.equal(annotation.cfi, cfi)
  assert.equal(annotation.excerpt, 'A marked passage')
  assert.equal(annotation.note, null)
  assert.equal(annotation.color, 'sage')

  const noted = await app.inject({
    method: 'POST',
    url: `/api/books/${book.id}/annotations`,
    headers: { cookie },
    payload: {
      kind: 'note',
      cfi: 'epubcfi(/6/4!/4/6)',
      excerpt: 'Another',
      note: 'Remember this',
      createdAt: base + 1000,
    },
  })
  assert.equal(noted.statusCode, 201)
  const note = (noted.json() as AnnotationResponse).annotation
  assert.equal(note.color, 'moss')

  const bookmarked = await app.inject({
    method: 'POST',
    url: `/api/books/${book.id}/annotations`,
    headers: { cookie },
    payload: { kind: 'bookmark', cfi: 'epubcfi(/6/6!/4/2)', color: 'opal', createdAt: base + 2000 },
  })
  assert.equal(bookmarked.statusCode, 201)

  const listed = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/annotations`,
    headers: { cookie },
  })
  const annotations = (listed.json() as AnnotationListResponse).annotations
  assert.equal(annotations.length, 3)
  assert.equal(annotations[0].kind, 'bookmark')

  const updated = await app.inject({
    method: 'PATCH',
    url: `/api/books/${book.id}/annotations/${annotation.id}`,
    headers: { cookie },
    payload: { note: 'A thought', color: 'sand' },
  })
  assert.equal(updated.statusCode, 200)
  annotation = (updated.json() as AnnotationResponse).annotation
  assert.equal(annotation.note, 'A thought')
  assert.equal(annotation.color, 'sand')

  const cleared = await app.inject({
    method: 'PATCH',
    url: `/api/books/${book.id}/annotations/${annotation.id}`,
    headers: { cookie },
    payload: { note: '' },
  })
  assert.equal(cleared.statusCode, 200)
  annotation = (cleared.json() as AnnotationResponse).annotation
  assert.equal(annotation.note, null)

  const wrongBook = await app.inject({
    method: 'PATCH',
    url: `/api/books/${other.id}/annotations/${annotation.id}`,
    headers: { cookie },
    payload: { color: 'opal' },
  })
  assert.equal(wrongBook.statusCode, 404)

  const wrongBookDelete = await app.inject({
    method: 'DELETE',
    url: `/api/books/${other.id}/annotations/${annotation.id}`,
    headers: { cookie },
  })
  assert.equal(wrongBookDelete.statusCode, 404)

  const removed = await app.inject({
    method: 'DELETE',
    url: `/api/books/${book.id}/annotations/${annotation.id}`,
    headers: { cookie },
  })
  assert.equal(removed.statusCode, 204)

  const gone = await app.inject({
    method: 'PATCH',
    url: `/api/books/${book.id}/annotations/${annotation.id}`,
    headers: { cookie },
    payload: { note: 'Nope' },
  })
  assert.equal(gone.statusCode, 404)

  const remaining = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/annotations`,
    headers: { cookie },
  })
  assert.equal((remaining.json() as AnnotationListResponse).annotations.length, 2)

  const otherBook = await app.inject({
    method: 'GET',
    url: `/api/books/${other.id}/annotations`,
    headers: { cookie },
  })
  assert.deepEqual((otherBook.json() as AnnotationListResponse).annotations, [])

  const missingBook = await app.inject({
    method: 'GET',
    url: '/api/books/9999/annotations',
    headers: { cookie },
  })
  assert.equal(missingBook.statusCode, 404)

  for (const payload of [
    { kind: 'doodle', cfi },
    { kind: 'highlight', cfi: '' },
    { kind: 'highlight', cfi, color: 'red' },
    { kind: 'highlight', cfi, excerpt: 'x'.repeat(4001) },
  ]) {
    const response = await app.inject({
      method: 'POST',
      url: `/api/books/${book.id}/annotations`,
      headers: { cookie },
      payload,
    })
    assert.equal(response.statusCode, 400, JSON.stringify(payload))
  }

  /* Notes are prose: paragraph breaks survive POST and PATCH, CRLF/CR and \t are normalised. */
  const multiline =
    'First paragraph.\r\n\r\nSecond paragraph, tab:\there.   \r\nThird line.\n\n\n\nFourth.\t\n'
  const withParagraphs = await app.inject({
    method: 'POST',
    url: `/api/books/${book.id}/annotations`,
    headers: { cookie },
    payload: { kind: 'note', cfi: 'epubcfi(/6/8!/4/2)', note: multiline },
  })
  assert.equal(withParagraphs.statusCode, 201)
  const prose = (withParagraphs.json() as AnnotationResponse).annotation
  assert.equal(
    prose.note,
    'First paragraph.\n\nSecond paragraph, tab:\there.\nThird line.\n\nFourth.',
  )

  const patchedProse = await app.inject({
    method: 'PATCH',
    url: `/api/books/${book.id}/annotations/${prose.id}`,
    headers: { cookie },
    payload: { note: 'One\r\n\rTwo\n\n\nThree' },
  })
  assert.equal(patchedProse.statusCode, 200)
  assert.equal(
    (patchedProse.json() as AnnotationResponse).annotation.note,
    'One\n\nTwo\n\nThree',
  )

  /* Oversized notes are capped at the stored maximum without splitting a surrogate pair. */
  const cappedNote =
    cleanMultilineText(`${'x'.repeat(3990)}\n\n${'tail '.repeat(100)}`, 4000) ?? ''
  assert.equal(cappedNote.length, 4000)
  assert.ok(cappedNote.startsWith('x'.repeat(3990)))

  const emojiNote = cleanMultilineText(`${'y'.repeat(3999)}\u{1F600}tail`, 4000) ?? ''
  assert.equal(emojiNote.length, 3999)
  assert.equal(/[\uD800-\uDFFF]/.test(emojiNote), false)

  /* A note made only of whitespace still clears to null. */
  const clearedProse = await app.inject({
    method: 'PATCH',
    url: `/api/books/${book.id}/annotations/${prose.id}`,
    headers: { cookie },
    payload: { note: ' \n\n\t\n ' },
  })
  assert.equal(clearedProse.statusCode, 200)
  assert.equal((clearedProse.json() as AnnotationResponse).annotation.note, null)

  /* A malformed or empty JSON body is a client error, not a server fault. */
  for (const payload of ['{', '']) {
    const malformed = await app.inject({
      method: 'PUT',
      url: `/api/books/${book.id}/progress`,
      headers: { cookie, 'content-type': 'application/json' },
      payload,
    })
    assert.equal(malformed.statusCode, 400, JSON.stringify(payload))
    assert.deepEqual(malformed.json(), { error: 'invalid_request' })
  }

  /* Body-limit and media-type failures keep their own status and a stable code. */
  const tooLarge = await app.inject({
    method: 'PUT',
    url: `/api/books/${book.id}/progress`,
    headers: { cookie, 'content-type': 'application/json' },
    payload: JSON.stringify({ cfi: 'x'.repeat(70 * 1024), fraction: 0, section: 0 }),
  })
  assert.equal(tooLarge.statusCode, 413)
  assert.deepEqual(tooLarge.json(), { error: 'body_too_large' })

  const unsupported = await app.inject({
    method: 'PUT',
    url: `/api/books/${book.id}/progress`,
    headers: { cookie, 'content-type': 'application/xml' },
    payload: '<progress />',
  })
  assert.equal(unsupported.statusCode, 415)
  assert.deepEqual(unsupported.json(), { error: 'invalid_request' })

  await app.close()
})

/* The point of ADR-0037: a highlight made with no network is created on the
 * device, so it carries its own id and the flush that carries it is replayable. */
test('an annotation keeps the id the client minted, so a replay is not a second row', async () => {
  const { app, cookie } = setup()
  const book = await addBook(app, cookie, 'Offline Book')
  const other = await addBook(app, cookie, 'Other Shelf')

  const id = randomUUID()
  const payload = {
    id,
    kind: 'highlight' as const,
    cfi,
    excerpt: 'Marked with the network down',
    color: 'sage' as const,
  }
  const post = (target: number, body: object) =>
    app.inject({
      method: 'POST',
      url: `/api/books/${target}/annotations`,
      headers: { cookie },
      payload: body,
    })

  const first = await post(book.id, payload)
  assert.equal(first.statusCode, 201)
  const stored = (first.json() as AnnotationResponse).annotation
  assert.equal(stored.id, id)

  /* the queue flushed twice: the same row comes back, and nothing is added */
  const replay = await post(book.id, payload)
  assert.equal(replay.statusCode, 200, 'a replayed create answers with the stored row')
  assert.deepEqual((replay.json() as AnnotationResponse).annotation, stored)

  const listed = await listAnnotationsOf(app, cookie, book.id)
  assert.equal((listed.json() as AnnotationListResponse).annotations.length, 1)

  /* an id is scoped by its book: the same uuid cannot move a row to another shelf */
  const elsewhere = await post(other.id, payload)
  assert.equal(elsewhere.statusCode, 404)
  assert.deepEqual(
    (await listAnnotationsOf(app, cookie, book.id)).json(),
    { annotations: [stored], nextCursor: null },
    'the first book keeps its row, untouched',
  )

  /* a replay is older than an edit: it must not undo one */
  const edited = await app.inject({
    method: 'PATCH',
    url: `/api/books/${book.id}/annotations/${id}`,
    headers: { cookie },
    payload: { note: 'Written after the flush' },
  })
  assert.equal(edited.statusCode, 200)
  const replayedLate = await post(book.id, payload)
  assert.equal(replayedLate.statusCode, 200)
  assert.equal(
    (replayedLate.json() as AnnotationResponse).annotation.note,
    'Written after the flush',
    'a replayed create lands on the row but does not overwrite the edit',
  )

  /* an older shell sends no id; the server mints one rather than refusing */
  const minted = await post(book.id, { kind: 'bookmark', cfi: 'epubcfi(/6/2!/4/2)' })
  assert.equal(minted.statusCode, 201)
  assert.match((minted.json() as AnnotationResponse).annotation.id, UUID)

  /* anything that is not a uuid is a client error, not a row with a nonsense key */
  const malformed = await post(book.id, { ...payload, id: 'offline-1' })
  assert.equal(malformed.statusCode, 400)

  await app.close()
})

test('a capture time dates an annotation and orders the list, clamped by the server', async () => {
  const { app, cookie } = setup()
  const book = await addBook(app, cookie, 'Dated Book')
  const now = Date.now()

  const post = (body: object) =>
    app.inject({
      method: 'POST',
      url: `/api/books/${book.id}/annotations`,
      headers: { cookie },
      payload: body,
    })

  const older = (
    await post({ kind: 'highlight', cfi, color: 'sage', createdAt: now - 3_000 })
  ).json() as AnnotationResponse
  const newer = (
    await post({
      kind: 'highlight',
      cfi: 'epubcfi(/6/4!/4/6)',
      color: 'moss',
      createdAt: now - 1_000,
    })
  ).json() as AnnotationResponse
  /* a broken clock cannot put a highlight in the future: it is clamped */
  const ahead = (
    await post({ kind: 'note', cfi: 'epubcfi(/6/6!/4/2)', createdAt: now + 365 * 86_400_000 })
  ).json() as AnnotationResponse

  const listed = await listAnnotationsOf(app, cookie, book.id)
  const annotations = (listed.json() as AnnotationListResponse).annotations
  assert.deepEqual(
    annotations.map((annotation) => annotation.id),
    [ahead.annotation.id, newer.annotation.id, older.annotation.id],
    'the day it was made decides the order, not the day it synced',
  )
  assert.equal(older.annotation.createdAt, now - 3_000)
  assert.equal(newer.annotation.createdAt, now - 1_000)
  assert.ok(
    Math.abs(ahead.annotation.createdAt - (now + 86_400_000)) < 5_000,
    'a capture a year ahead is clamped to the skew the server allows',
  )
  assert.ok(
    ahead.annotation.updatedAt >= now && ahead.annotation.updatedAt < now + 60_000,
    'updatedAt stays the server clock, not the client capture',
  )

  /* Ajv coerces a `null` to 0: an absent capture time must stay absent */
  const nullish = (
    await post({ kind: 'bookmark', cfi: 'epubcfi(/6/8!/4/2)', createdAt: null })
  ).json() as AnnotationResponse
  assert.ok(nullish.annotation.createdAt >= now, 'null is not the epoch')

  await app.close()
})

test('deleting a book removes its progress and annotations', async () => {
  const { app, db, cookie } = setup()
  const book = await addBook(app, cookie, 'Temporary Book')

  await app.inject({
    method: 'PUT',
    url: `/api/books/${book.id}/progress`,
    headers: { cookie },
    payload: { cfi, fraction: 0.25, section: 1 },
  })
  const created = await app.inject({
    method: 'POST',
    url: `/api/books/${book.id}/annotations`,
    headers: { cookie },
    payload: { kind: 'highlight', cfi, excerpt: 'Gone with the book' },
  })
  assert.equal(created.statusCode, 201)

  const removed = await app.inject({
    method: 'DELETE',
    url: `/api/books/${book.id}`,
    headers: { cookie },
  })
  assert.equal(removed.statusCode, 204)

  const progressCount = db
    .prepare('select count(*) as count from progress where book_id = ?')
    .get(book.id) as { count: number }
  const annotationCount = db
    .prepare('select count(*) as count from annot where book_id = ?')
    .get(book.id) as { count: number }
  assert.equal(progressCount.count, 0)
  assert.equal(annotationCount.count, 0)

  await app.close()
})

test('every reader route requires a session', async () => {
  const { app } = setup()
  const requests = [
    { method: 'GET' as const, url: '/api/books/1/progress' },
    { method: 'PUT' as const, url: '/api/books/1/progress', payload: { cfi, fraction: 0, section: 0 } },
    { method: 'GET' as const, url: '/api/books/1/annotations' },
    {
      method: 'POST' as const,
      url: '/api/books/1/annotations',
      payload: { kind: 'bookmark' as const, cfi },
    },
    /* a well-formed id, so the route is the one answering: validation runs
     * before the guard, and a malformed param would answer 400 instead */
    {
      method: 'PATCH' as const,
      url: `/api/books/1/annotations/${randomUUID()}`,
      payload: { color: 'opal' },
    },
    { method: 'DELETE' as const, url: `/api/books/1/annotations/${randomUUID()}` },
  ]

  for (const request of requests) {
    const response = await app.inject(request)
    assert.equal(response.statusCode, 401, `${request.method} ${request.url}`)
  }

  await app.close()
})

/* Cross-book isolation: every positive write above lands on the first book a
 * fresh database creates (id 1), so a repository that ignored its `bookId`
 * argument and wrote to book 1 would keep those tests green. These tests write
 * only to a second book and read book 1 back to prove nothing leaked. */

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function getProgressOf(app: ReturnType<typeof buildApp>, cookie: string, bookId: number | string) {
  return app.inject({ method: 'GET', url: `/api/books/${bookId}/progress`, headers: { cookie } })
}

function listAnnotationsOf(
  app: ReturnType<typeof buildApp>,
  cookie: string,
  bookId: number | string,
) {
  return app.inject({ method: 'GET', url: `/api/books/${bookId}/annotations`, headers: { cookie } })
}

test('a second book owns its progress and annotations and book 1 stays untouched', async () => {
  const { app, db, cookie } = setup()
  const first = await addBook(app, cookie, 'First Book')
  const second = await addBook(app, cookie, 'Second Book')
  assert.notEqual(second.id, first.id, 'the fixtures must produce two distinct book ids')

  const secondCfi = 'epubcfi(/6/10!/4/8,/1:3,/1:29)'
  const saved = await app.inject({
    method: 'PUT',
    url: `/api/books/${second.id}/progress`,
    headers: { cookie },
    payload: { cfi: secondCfi, fraction: 0.63, section: 7 },
  })
  assert.equal(saved.statusCode, 200)
  const secondProgress = (saved.json() as ProgressResponse).progress
  assert.equal(secondProgress?.bookId, second.id)
  assert.equal(secondProgress?.cfi, secondCfi)
  assert.equal(secondProgress?.fraction, 0.63)
  assert.equal(secondProgress?.section, 7)
  assert.equal(typeof secondProgress?.updatedAt, 'number')

  const firstLoad = await getProgressOf(app, cookie, first.id)
  assert.equal(firstLoad.statusCode, 200)
  assert.equal((firstLoad.json() as ProgressResponse).progress, null)

  const created = await app.inject({
    method: 'POST',
    url: `/api/books/${second.id}/annotations`,
    headers: { cookie },
    payload: { kind: 'highlight', cfi: secondCfi, excerpt: 'A second-book passage', color: 'sand' },
  })
  assert.equal(created.statusCode, 201)
  const annotation = (created.json() as AnnotationResponse).annotation
  assert.equal(annotation.bookId, second.id)
  assert.equal(annotation.kind, 'highlight')
  assert.equal(annotation.cfi, secondCfi)
  assert.equal(annotation.excerpt, 'A second-book passage')
  assert.equal(annotation.note, null)
  assert.equal(annotation.color, 'sand')
  assert.equal(annotation.createdAt, annotation.updatedAt)

  const expectedAnnotation = {
    id: annotation.id,
    bookId: second.id,
    kind: 'highlight',
    cfi: secondCfi,
    dialect: 'cfi',
    excerpt: 'A second-book passage',
    note: null,
    color: 'sand',
    createdAt: annotation.createdAt,
    updatedAt: annotation.createdAt,
  }

  const firstList = await listAnnotationsOf(app, cookie, first.id)
  assert.equal(firstList.statusCode, 200)
  assert.deepEqual((firstList.json() as AnnotationListResponse).annotations, [])

  const secondList = await listAnnotationsOf(app, cookie, second.id)
  assert.equal(secondList.statusCode, 200)
  assert.deepEqual((secondList.json() as AnnotationListResponse).annotations, [expectedAnnotation])

  /* Book 1 now has its own progress: book 2 must keep exactly its own row. */
  const firstSave = await app.inject({
    method: 'PUT',
    url: `/api/books/${first.id}/progress`,
    headers: { cookie },
    payload: { cfi: 'epubcfi(/6/2!/4/2)', fraction: 0.11, section: 1 },
  })
  assert.equal(firstSave.statusCode, 200)
  const firstProgress = (firstSave.json() as ProgressResponse).progress
  assert.equal(firstProgress?.bookId, first.id)
  assert.equal(firstProgress?.cfi, 'epubcfi(/6/2!/4/2)')
  assert.equal(firstProgress?.fraction, 0.11)
  assert.equal(firstProgress?.section, 1)

  const secondStill = await getProgressOf(app, cookie, second.id)
  assert.deepEqual((secondStill.json() as ProgressResponse).progress, secondProgress)

  /* The wrong pairing is a 404 and must leave the other book's row alone. */
  const wrongPatch = await app.inject({
    method: 'PATCH',
    url: `/api/books/${first.id}/annotations/${annotation.id}`,
    headers: { cookie },
    payload: { note: 'Hijacked', color: 'opal' },
  })
  assert.equal(wrongPatch.statusCode, 404)

  const wrongDelete = await app.inject({
    method: 'DELETE',
    url: `/api/books/${first.id}/annotations/${annotation.id}`,
    headers: { cookie },
  })
  assert.equal(wrongDelete.statusCode, 404)

  const secondIntact = await listAnnotationsOf(app, cookie, second.id)
  assert.deepEqual((secondIntact.json() as AnnotationListResponse).annotations, [
    expectedAnnotation,
  ])
  assert.deepEqual(
    (await listAnnotationsOf(app, cookie, first.id)).json(),
    { annotations: [], nextCursor: null },
    'a cross-book PATCH or DELETE must not move the row to book 1',
  )

  /* A progress write for a book that does not exist inserts nothing (the 404
   * itself is covered by the first test). */
  const progressRows = () =>
    (db.prepare('select count(*) as count from progress').get() as { count: number }).count
  const before = progressRows()
  const ghostCfi = 'epubcfi(/6/12!/4/2,/1:0,/1:4)'
  await app.inject({
    method: 'PUT',
    url: '/api/books/9999/progress',
    headers: { cookie },
    payload: { cfi: ghostCfi, fraction: 0.5, section: 0 },
  })
  assert.equal(progressRows(), before)
  const ghostRows = db
    .prepare('select count(*) as count from progress where cfi = ?')
    .get(ghostCfi) as { count: number }
  assert.equal(ghostRows.count, 0)

  await app.close()
})

test('the annotation list is a page, and the cursor walks it exactly once', async () => {
  const { app, cookie } = setup()
  const book = await addBook(app, cookie, 'Busy Book')

  const create = (index: number, createdAt: number) =>
    app.inject({
      method: 'POST',
      url: `/api/books/${book.id}/annotations`,
      headers: { cookie },
      payload: {
        kind: 'highlight',
        cfi: `epubcfi(/6/4!/4/2,/1:${index},/1:${index + 4})`,
        excerpt: `passage ${index}`,
        /* every tenth shares a capture time with its neighbour, so a page
           boundary can land inside a tie and the cursor has to survive it */
        createdAt,
      },
    })

  const total = 460
  const base = Date.UTC(2026, 0, 1)
  for (let index = 0; index < total; index += 1) {
    const response = await create(index, base + Math.floor(index / 2) * 1000)
    assert.equal(response.statusCode, 201)
  }

  const first = await listAnnotationsOf(app, cookie, book.id)
  assert.equal(first.statusCode, 200)
  const firstPage = first.json() as AnnotationListResponse
  assert.equal(firstPage.annotations.length, 200, 'the default page is bounded')
  assert.ok(firstPage.nextCursor, 'and it says there is more')

  /* walking has to see every row once, newest first, ties included */
  const seen: string[] = []
  let cursor: string | null = firstPage.nextCursor
  let pages = 1
  let previous: number | null = null
  const checkOrder = (createdAt: number) => {
    if (previous !== null) {
      assert.ok(createdAt <= previous, 'a page keeps the newest-first order')
    }
    previous = createdAt
  }
  for (const row of firstPage.annotations) {
    seen.push(row.id)
    checkOrder(row.createdAt)
  }

  let secondPageCursor: string | null = null
  let secondPageFirstId: string | null = null
  while (cursor) {
    const next: string = cursor
    const response: Awaited<ReturnType<typeof app.inject>> = await app.inject({
      method: 'GET',
      url: `/api/books/${book.id}/annotations?cursor=${encodeURIComponent(next)}`,
      headers: { cookie },
    })
    assert.equal(response.statusCode, 200)
    const page = response.json() as AnnotationListResponse
    assert.ok(page.annotations.length <= 200)
    if (pages === 1) {
      secondPageCursor = next
      secondPageFirstId = page.annotations[0].id
    }
    for (const row of page.annotations) {
      seen.push(row.id)
      checkOrder(row.createdAt)
    }
    cursor = page.nextCursor
    pages += 1
    assert.ok(pages < 10, 'the walk terminates')
  }
  assert.ok(secondPageCursor && secondPageFirstId, 'the walk saw two pages')

  assert.equal(seen.length, total, 'every annotation is on exactly one page')
  assert.equal(new Set(seen).size, total, 'no row is repeated across a page boundary')

  /* the limit is honoured, and a cursor the server did not mint is a 400 */
  const small = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/annotations?limit=25`,
    headers: { cookie },
  })
  assert.equal((small.json() as AnnotationListResponse).annotations.length, 25)

  for (const bad of ['not-a-cursor', 'MTIz', 'c29tZXRoaW5nOmVsc2U']) {
    const response = await app.inject({
      method: 'GET',
      url: `/api/books/${book.id}/annotations?cursor=${bad}`,
      headers: { cookie },
    })
    assert.equal(response.statusCode, 400, `${bad} is not a cursor`)
  }

  const tooBig = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/annotations?limit=9999`,
    headers: { cookie },
  })
  assert.equal(tooBig.statusCode, 400, 'a page cannot be asked to be unbounded')

  /* a tombstone between two pages neither resurrects nor skips a row: the row
     deleted here is the first one the *second* page served, so it would be back
     if the filter were wrong */
  const removed = await app.inject({
    method: 'DELETE',
    url: `/api/books/${book.id}/annotations/${secondPageFirstId}`,
    headers: { cookie },
  })
  assert.equal(removed.statusCode, 204)

  const resumed = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/annotations?cursor=${encodeURIComponent(secondPageCursor!)}`,
    headers: { cookie },
  })
  const resumedPage = resumed.json() as AnnotationListResponse
  assert.ok(
    !resumedPage.annotations.some((row) => row.id === secondPageFirstId),
    'a deleted row does not come back on the page it belonged to',
  )
  assert.equal(resumedPage.annotations.length, 200, 'and it does not shorten the page')
  assert.notEqual(resumedPage.annotations[0].id, secondPageFirstId, 'the page moved on')

  /* a cursor is minted for one book: it cannot page another (ADR-0047) */
  const elsewhere = await addBook(app, cookie, 'Another Book')
  const crossing = await app.inject({
    method: 'GET',
    url: `/api/books/${elsewhere.id}/annotations?cursor=${encodeURIComponent(secondPageCursor!)}`,
    headers: { cookie },
  })
  assert.equal(crossing.statusCode, 400, 'a cursor from another book is refused')

  await app.close()
})

test('an annotation created with a capture answers with it, so a queued edit can be ordered', async () => {
  const { app, cookie } = setup()
  const book = await addBook(app, cookie, 'Capture Book')

  /* the phone sends the day it made the highlight, not the day it synced */
  const createdAt = Date.now() - 5_000
  const created = await app.inject({
    method: 'POST',
    url: `/api/books/${book.id}/annotations`,
    headers: { cookie },
    payload: { kind: 'note', cfi: 'epubcfi(/6/4!/4/2)', note: 'words', createdAt },
  })
  assert.equal(created.statusCode, 201)

  /* the answer carries the row's content capture: it is what an edit still
   * queued on this phone is compared against before it may overwrite the row
   * another device captured later (ADR-0078) */
  assert.equal((created.json() as AnnotationResponse).annotation.capturedAt, createdAt)

  await app.close()
})

test('the annotation list payload carries every field, newest first', async () => {
  const { app, db, cookie } = setup()
  const book = await addBook(app, cookie, 'Field Book')

  const highlightCfi = 'epubcfi(/6/4!/4/2,/1:0,/1:16)'
  const noteCfi = 'epubcfi(/6/4!/4/6,/2:1,/2:11)'
  const bookmarkCfi = 'epubcfi(/6/8!/4/2)'

  const highlightResponse = await app.inject({
    method: 'POST',
    url: `/api/books/${book.id}/annotations`,
    headers: { cookie },
    payload: { kind: 'highlight', cfi: highlightCfi, excerpt: 'A marked passage', color: 'sage' },
  })
  assert.equal(highlightResponse.statusCode, 201)
  const highlight = (highlightResponse.json() as AnnotationResponse).annotation

  await delay(10)
  const noteResponse = await app.inject({
    method: 'POST',
    url: `/api/books/${book.id}/annotations`,
    headers: { cookie },
    payload: {
      kind: 'note',
      cfi: noteCfi,
      excerpt: 'Selected words',
      note: 'Remember this',
      color: 'sand',
    },
  })
  assert.equal(noteResponse.statusCode, 201)
  const note = (noteResponse.json() as AnnotationResponse).annotation

  await delay(10)
  const bookmarkResponse = await app.inject({
    method: 'POST',
    url: `/api/books/${book.id}/annotations`,
    headers: { cookie },
    payload: { kind: 'bookmark', cfi: bookmarkCfi },
  })
  assert.equal(bookmarkResponse.statusCode, 201)
  const bookmark = (bookmarkResponse.json() as AnnotationResponse).annotation

  assert.ok(
    highlight.createdAt < note.createdAt && note.createdAt < bookmark.createdAt,
    'the fixtures need three distinct millisecond timestamps to fix the list order',
  )

  const listed = await listAnnotationsOf(app, cookie, book.id)
  assert.equal(listed.statusCode, 200)
  const annotations = (listed.json() as AnnotationListResponse).annotations

  assert.deepEqual(annotations, [
    {
      id: bookmark.id,
      bookId: book.id,
      kind: 'bookmark',
      cfi: bookmarkCfi,
      dialect: 'cfi',
      excerpt: null,
      note: null,
      color: 'moss',
      createdAt: bookmark.createdAt,
      updatedAt: bookmark.createdAt,
    },
    {
      id: note.id,
      bookId: book.id,
      kind: 'note',
      cfi: noteCfi,
      dialect: 'cfi',
      excerpt: 'Selected words',
      note: 'Remember this',
      color: 'sand',
      createdAt: note.createdAt,
      updatedAt: note.createdAt,
    },
    {
      id: highlight.id,
      bookId: book.id,
      kind: 'highlight',
      cfi: highlightCfi,
      dialect: 'cfi',
      excerpt: 'A marked passage',
      note: null,
      color: 'sage',
      createdAt: highlight.createdAt,
      updatedAt: highlight.createdAt,
    },
  ])

  /* `created_at desc, id desc`: two rows sharing a millisecond are ordered by
   * their id, which is the immutable key a page cursor can name — the rowid is
   * an internal number `VACUUM` may renumber (ADR-0047). */
  const tieAt = bookmark.createdAt + 1_000
  const insert = db.prepare(
    `insert into annot (id, book_id, kind, cfi, excerpt, note, color, created_at, updated_at)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const firstTie = randomUUID()
  const secondTie = randomUUID()
  insert.run(firstTie, book.id, 'bookmark', 'epubcfi(/6/10!/4/2)', null, null, 'opal', tieAt, tieAt)
  insert.run(secondTie, book.id, 'bookmark', 'epubcfi(/6/12!/4/2)', null, null, 'opal', tieAt, tieAt)

  /* The row inserted last, with the oldest timestamp: `created_at` decides the
   * order and the tiebreaker never applies across timestamps, so it sorts last. */
  const staleAt = highlight.createdAt - 5_000
  const staleCfi = 'epubcfi(/6/2!/4/2)'
  const staleId = randomUUID()
  insert.run(staleId, book.id, 'note', staleCfi, 'Earlier words', 'Older note', 'moss', staleAt, staleAt)

  const tied = await listAnnotationsOf(app, cookie, book.id)
  const tiedAnnotations = (tied.json() as AnnotationListResponse).annotations
  assert.deepEqual(
    tiedAnnotations.map((item) => item.id),
    [[firstTie, secondTie].sort().reverse(), bookmark.id, note.id, highlight.id].flat().concat(staleId),
    'created_at desc decides the order; the id only breaks ties, descending',
  )
  assert.deepEqual(tiedAnnotations[5], {
    id: staleId,
    bookId: book.id,
    kind: 'note',
    cfi: staleCfi,
    dialect: 'cfi',
    excerpt: 'Earlier words',
    note: 'Older note',
    color: 'moss',
    createdAt: staleAt,
    updatedAt: staleAt,
  })
  assert.deepEqual(tiedAnnotations.slice(2, 5), annotations)

  /* PATCH moves `updatedAt` only; `createdAt` is immutable. */
  await delay(10)
  const patchedResponse = await app.inject({
    method: 'PATCH',
    url: `/api/books/${book.id}/annotations/${highlight.id}`,
    headers: { cookie },
    payload: { note: 'A written thought', color: 'opal' },
  })
  assert.equal(patchedResponse.statusCode, 200)
  const patched = (patchedResponse.json() as AnnotationResponse).annotation
  assert.equal(patched.createdAt, highlight.createdAt)
  assert.ok(patched.updatedAt > highlight.createdAt)

  const clearedResponse = await app.inject({
    method: 'PATCH',
    url: `/api/books/${book.id}/annotations/${note.id}`,
    headers: { cookie },
    payload: { note: '' },
  })
  assert.equal(clearedResponse.statusCode, 200)
  const clearedNote = (clearedResponse.json() as AnnotationResponse).annotation
  assert.ok(clearedNote.updatedAt > note.updatedAt, 'a PATCH must move updatedAt forward')
  assert.equal(clearedNote.note, null)

  const afterPatch = await listAnnotationsOf(app, cookie, book.id)
  const afterPatchAnnotations = (afterPatch.json() as AnnotationListResponse).annotations
  assert.deepEqual(
    afterPatchAnnotations.map((item) => item.id),
    tiedAnnotations.map((item) => item.id),
    'the list is ordered by created_at, so a PATCH must not reorder it',
  )
  assert.deepEqual(afterPatchAnnotations[3], clearedNote)
  assert.equal(afterPatchAnnotations[3].createdAt, note.createdAt)
  assert.deepEqual(afterPatchAnnotations[4], {
    id: highlight.id,
    bookId: book.id,
    kind: 'highlight',
    cfi: highlightCfi,
    dialect: 'cfi',
    excerpt: 'A marked passage',
    note: 'A written thought',
    color: 'opal',
    createdAt: highlight.createdAt,
    updatedAt: patched.updatedAt,
  })
  assert.deepEqual(afterPatchAnnotations[5], tiedAnnotations[5])

  await app.close()
})

test('an annotation carries its dialect: a locator round-trips and a replay keeps the stored one', async () => {
  const { app, cookie } = setup()
  const book = await addBook(app, cookie, 'Locator Book')

  const locator = JSON.stringify({
    href: 'chapter-1.xhtml',
    type: 'text',
    locations: { cfi: 'epubcfi(/6/4!/4/2,/1:0,/1:16)', progression: 0.42 },
  })
  const post = (body: object) =>
    app.inject({
      method: 'POST',
      url: `/api/books/${book.id}/annotations`,
      headers: { cookie },
      payload: body,
    })

  /* omitted dialect is a CFI, the default every pre-dialect row carries */
  const legacy = await post({ kind: 'bookmark', cfi })
  assert.equal(legacy.statusCode, 201)
  assert.equal((legacy.json() as AnnotationResponse).annotation.dialect, 'cfi')

  const id = randomUUID()
  const created = await post({
    id,
    kind: 'highlight',
    cfi: locator,
    dialect: 'locator',
    excerpt: 'Marked on the phone',
    color: 'sage',
  })
  assert.equal(created.statusCode, 201)
  const stored = (created.json() as AnnotationResponse).annotation
  assert.equal(stored.cfi, locator)
  assert.equal(stored.dialect, 'locator')

  /* the list is where another client reads it back, dialect included */
  const listed = await listAnnotationsOf(app, cookie, book.id)
  const annotations = (listed.json() as AnnotationListResponse).annotations
  assert.equal(annotations.find((item) => item.id === id)?.dialect, 'locator')
  assert.equal(annotations.find((item) => item.id === id)?.cfi, locator)

  /* a replay is the stored row (ADR-0037), dialect and all: a resend that
   * omits the dialect — or wrongly claims CFI — must not rewrite it */
  const replayOmitted = await post({ id, kind: 'highlight', cfi: locator, excerpt: 'Marked on the phone', color: 'sage' })
  assert.equal(replayOmitted.statusCode, 200)
  assert.deepEqual((replayOmitted.json() as AnnotationResponse).annotation, stored)

  const replayWrongDialect = await post({ id, kind: 'highlight', cfi: locator, dialect: 'cfi', excerpt: 'Marked on the phone', color: 'sage' })
  assert.equal(replayWrongDialect.statusCode, 200)
  assert.equal((replayWrongDialect.json() as AnnotationResponse).annotation.dialect, 'locator')

  /* a PATCH edits note and color only; the dialect a locator was stored in
   * is not the patch's to change */
  const patched = await app.inject({
    method: 'PATCH',
    url: `/api/books/${book.id}/annotations/${id}`,
    headers: { cookie },
    payload: { note: 'Written on the phone' },
  })
  assert.equal(patched.statusCode, 200)
  assert.equal((patched.json() as AnnotationResponse).annotation.dialect, 'locator')
  assert.equal((patched.json() as AnnotationResponse).annotation.cfi, locator)

  /* anything outside the enum is a client error, not a third dialect */
  const invalid = await post({ kind: 'highlight', cfi, dialect: 'epub' })
  assert.equal(invalid.statusCode, 400)

  await app.close()
})
