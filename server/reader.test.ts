import assert from 'node:assert/strict'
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

  const created = await app.inject({
    method: 'POST',
    url: `/api/books/${book.id}/annotations`,
    headers: { cookie },
    payload: { kind: 'highlight', cfi, excerpt: 'A marked passage', color: 'sage' },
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
    payload: { kind: 'note', cfi: 'epubcfi(/6/4!/4/6)', excerpt: 'Another', note: 'Remember this' },
  })
  assert.equal(noted.statusCode, 201)
  const note = (noted.json() as AnnotationResponse).annotation
  assert.equal(note.color, 'moss')

  const bookmarked = await app.inject({
    method: 'POST',
    url: `/api/books/${book.id}/annotations`,
    headers: { cookie },
    payload: { kind: 'bookmark', cfi: 'epubcfi(/6/6!/4/2)', color: 'opal' },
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
    { method: 'PATCH' as const, url: '/api/books/1/annotations/1', payload: { color: 'opal' } },
    { method: 'DELETE' as const, url: '/api/books/1/annotations/1' },
  ]

  for (const request of requests) {
    const response = await app.inject(request)
    assert.equal(response.statusCode, 401, `${request.method} ${request.url}`)
  }

  await app.close()
})
