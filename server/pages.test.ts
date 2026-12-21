import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import {
  GENRES,
  type BookFormat,
  type BookListResponse,
  type BookSummary,
  type Genre,
} from '../shared/books.ts'
import { buildApp } from './app.ts'
import { createSession } from './auth/session-store.ts'
import { upsertOwner } from './auth/service.ts'
import { deleteBook, insertBook, updateBook } from './catalogue/repository.ts'
import { loadConfig } from './config.ts'
import { openDatabase, type Db } from './db.ts'

/**
 * `GET /api/books` is a page, not the library (ADR-0039). The suite seeds rows
 * straight into SQLite: an upload is `books.test.ts`'s subject, and importing
 * three thousand EPUBs to measure a page would test the importer again.
 */

const USERNAME = 'owner'
const PASSWORD = 'correct-horse-battery'
const dirs: string[] = []

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'library-pages-'))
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

type Seed = {
  title: string
  authors?: string[]
  format?: BookFormat
  subjects?: string[]
  genres?: Genre[]
  /** the file carried no usable title or author: the row says so */
  needsReview?: boolean
  addedAt?: number
  /** 0–1; omitted means never opened */
  fraction?: number
  readAt?: number
}

let sequence = 0

/** One row through the real importer path, so author and tag rows are real too. */
function seed(db: Db, input: Seed) {
  sequence += 1
  const id = sequence
  const addedAt = input.addedAt ?? Date.UTC(2025, 0, 1) + id * 1000

  const book = insertBook(db, {
    title: input.title,
    authors: input.authors ?? ['A. Author'],
    format: input.format ?? 'epub',
    path: `books/${id}.epub`,
    size: 1024,
    hash: `hash-${id}`,
    originalName: `${id}.epub`,
    language: null,
    coverPath: null,
    coverMime: null,
    titleSource: input.needsReview ? 'filename' : 'file',
    subjects: input.subjects ?? [],
    genres: input.genres ?? [],
    now: addedAt,
  })

  if (input.fraction !== undefined) {
    const readAt = input.readAt ?? addedAt
    db.prepare(
      `insert into progress (book_id, cfi, fraction, section, updated_at, captured_at)
       values (?, 'epubcfi(/6/2!/4/2)', ?, 0, ?, ?)`,
    ).run(book.id, input.fraction, readAt, readAt)
  }

  return book
}

function get(
  app: ReturnType<typeof buildApp>,
  cookie: string,
  query = '',
): Promise<{ statusCode: number; json: () => unknown; rawPayload: Buffer }> {
  return app.inject({
    method: 'GET',
    url: `/api/books${query ? `?${query}` : ''}`,
    headers: { cookie },
  })
}

test('the first request is a page: sixty summaries, a cursor and the library total', async () => {
  const { app, db, cookie } = setup()
  for (let index = 0; index < 130; index += 1) seed(db, { title: `Book ${index}` })

  const response = await get(app, cookie)
  assert.equal(response.statusCode, 200)
  const page = response.json() as BookListResponse

  assert.equal(page.books.length, 60, 'the default page is bounded')
  assert.equal(page.total, 130, 'the total is the filtered set, not the page')
  assert.equal(page.totalBytes, 130 * 1024)
  assert.ok(page.nextCursor, 'there is a second page')
  assert.equal(page.books[0].title, 'Book 129', 'newest first, as before')
})

test('the cursor walks every book once, newest first, and then stops', async () => {
  const { app, db, cookie } = setup()
  for (let index = 0; index < 130; index += 1) seed(db, { title: `Book ${index}` })

  const seen: BookSummary[] = []
  let cursor: string | null = null
  let requests = 0

  do {
    const response = await get(app, cookie, cursor ? `cursor=${cursor}` : '')
    assert.equal(response.statusCode, 200)
    const page = response.json() as BookListResponse

    assert.ok(page.books.length <= 60)
    seen.push(...page.books)
    cursor = page.nextCursor
    requests += 1
    assert.ok(requests < 10, 'the walk must terminate')
  } while (cursor)

  assert.equal(seen.length, 130, 'every book appears exactly once')
  assert.equal(new Set(seen.map((book) => book.id)).size, 130)

  /* the keyset is (added_at desc, id desc): a page boundary cannot repeat or skip */
  for (let index = 1; index < seen.length; index += 1) {
    const previous = seen[index - 1]
    const current = seen[index]
    assert.ok(
      previous.addedAt > current.addedAt ||
        (previous.addedAt === current.addedAt && previous.id > current.id),
      `out of order at ${index}: ${previous.id} then ${current.id}`,
    )
  }
})

test('a limit is bounded by the schema, and a cursor the server did not mint is refused', async () => {
  const { app, db, cookie } = setup()
  for (let index = 0; index < 250; index += 1) seed(db, { title: `Book ${index}` })

  /* the schema and the repository agree on the maximum: a client that asks for
     more is told so instead of silently getting a shorter page */
  const over = await get(app, cookie, 'limit=1000')
  assert.equal(over.statusCode, 400)

  const capped = (await get(app, cookie, 'limit=200')).json() as BookListResponse
  assert.equal(capped.books.length, 200, 'the largest page is exactly 200')
  assert.ok(capped.nextCursor)

  const tiny = (await get(app, cookie, 'limit=1')).json() as BookListResponse
  assert.equal(tiny.books.length, 1)

  const forged = await get(app, cookie, 'cursor=not-a-cursor')
  assert.equal(forged.statusCode, 400)

  /* a cursor is a position in an order, not a free-form filter */
  const wrongOrder = await get(app, cookie, 'sort=reading&cursor=not-a-cursor')
  assert.equal(wrongOrder.statusCode, 400, 'a malformed cursor is still a 400')

  const badSort = await get(app, cookie, 'sort=title')
  assert.equal(badSort.statusCode, 400)

  const badGenre = await get(app, cookie, 'genre=poetry-and-cats')
  assert.equal(badGenre.statusCode, 400)
})

test('an empty cursor is refused instead of answering the first page', async () => {
  const { app, db, cookie } = setup()
  seed(db, { title: 'A Book' })

  const response = await get(app, cookie, 'cursor=')
  assert.equal(response.statusCode, 400)
  assert.deepEqual(response.json(), { error: 'invalid_request' })
  await app.close()
})

test('search folds diacritics and case, and hits title, authors, subjects and genres', async () => {
  const { app, db, cookie } = setup()

  seed(db, {
    title: 'The Emigrants',
    authors: ['W. G. Sebald'],
    subjects: ['Memory'],
    genres: ['fiction'],
  })
  seed(db, {
    title: 'Austerlitz',
    authors: ['W. G. SÉBALD'],
    subjects: ['Holocaust'],
    genres: ['history'],
  })
  seed(db, {
    title: 'Foundation',
    authors: ['Isaac Asimov'],
    subjects: ['Psychohistory'],
    genres: ['science-fiction'],
  })

  const titles = async (q: string) => {
    const response = await get(app, cookie, `q=${encodeURIComponent(q)}`)
    assert.equal(response.statusCode, 200)
    return (response.json() as BookListResponse).books.map((book) => book.title).sort()
  }

  assert.deepEqual(await titles('sebald'), ['Austerlitz', 'The Emigrants'])
  assert.deepEqual(await titles('SEBALD'), ['Austerlitz', 'The Emigrants'])
  assert.deepEqual(await titles('Sébald'), ['Austerlitz', 'The Emigrants'])
  assert.deepEqual(await titles('emigrants'), ['The Emigrants'])
  assert.deepEqual(await titles('asimov'), ['Foundation'])

  /* the chip and the search agree on a genre's label, hyphen and all */
  assert.deepEqual(await titles('science fiction'), ['Foundation'])
  assert.deepEqual(await titles('science-fiction'), ['Foundation'])

  /* a subject is still searchable, as it was when the filter was client-side */
  assert.deepEqual(await titles('psychohistory'), ['Foundation'])

  /* the hyphen rule is the server's: a subject written "Body-Mind-Spirit" is
     found by the words a person types, and it keeps the file's own spelling */
  seed(db, { title: 'The Whole Self', subjects: ['Body-Mind-Spirit'] })
  assert.deepEqual(await titles('body mind'), ['The Whole Self'])
  assert.deepEqual(await titles('body-mind'), ['The Whole Self'])

  /* a wildcard in the needle is a character, not a permission — on the short
     path (a LIKE) and on the trigram path, where a phrase is what is matched */
  assert.deepEqual(await titles('%'), [])
  assert.deepEqual(await titles('_'), [])

  seed(db, { title: 'At 100% Scale', subjects: ['Under_Score'] })
  assert.deepEqual(await titles('100%'), ['At 100% Scale'])
  assert.deepEqual(await titles('nder_sc'), ['At 100% Scale'])
  assert.deepEqual(await titles('0% S'), ['At 100% Scale'])

  /* two emoji are two characters, not four UTF-16 units: the trigram index has
     nothing to answer, so the fallback has to catch it */
  seed(db, { title: 'Two 🜁🜂 Signs' })
  assert.deepEqual(await titles('🜁🜂'), ['Two 🜁🜂 Signs'])
})

test('a search carrying a NUL byte is refused instead of answering 500', async () => {
  const { app, cookie } = setup()

  const response = await get(app, cookie, 'q=a%00b')
  assert.equal(response.statusCode, 400)
  assert.deepEqual(response.json(), { error: 'invalid_request' })

  /* the short-needle path refuses it too, instead of answering a page */
  const short = await get(app, cookie, 'q=a%00')
  assert.equal(short.statusCode, 400)
  assert.deepEqual(short.json(), { error: 'invalid_request' })
  await app.close()
})

test('the search index follows an edit and a delete, and stays a substring', async () => {
  const { app, db, cookie } = setup()

  const book = seed(db, {
    title: 'The Emigrants',
    authors: ['W. G. Sebald'],
    subjects: ['Memory'],
    genres: ['fiction'],
  })

  const titles = async (q: string) => {
    const response = await get(app, cookie, `q=${encodeURIComponent(q)}`)
    assert.equal(response.statusCode, 200)
    return (response.json() as BookListResponse).books.map((entry) => entry.title)
  }

  assert.deepEqual(await titles('migrants'), ['The Emigrants'], 'a substring, not a prefix')

  /* the index is written by the repository, so an edit has to move it too */
  updateBook(db, book.id, { title: 'Austerlitz' })
  assert.deepEqual(await titles('emigrants'), [])
  assert.deepEqual(await titles('austerlitz'), ['Austerlitz'])

  updateBook(db, book.id, { authors: ['Grace Hopper'] })
  assert.deepEqual(await titles('sebald'), [])
  assert.deepEqual(await titles('hopper'), ['Austerlitz'])

  updateBook(db, book.id, { subjects: ['Holocaust'] })
  assert.deepEqual(await titles('memory'), [])
  assert.deepEqual(await titles('holocaust'), ['Austerlitz'])

  /* a needle shorter than the trigram the index is built from still answers */
  assert.deepEqual(await titles('au'), ['Austerlitz'])

  /* and the query language is not the reader's: a quote is a character */
  updateBook(db, book.id, { title: 'The "Quoted" Book' })
  assert.deepEqual(await titles('"quoted"'), ['The "Quoted" Book'])

  /* a delete takes the index row with it */
  deleteBook(db, book.id)
  assert.deepEqual(await titles('quoted'), [])
  assert.deepEqual(await titles('austerlitz'), [])
})

test('renaming an author or a tag moves the index with it', async () => {
  const { app, db, cookie } = setup()
  seed(db, { title: 'Austerlitz', authors: ['W. G. Sebald'], subjects: ['Memory'], genres: ['fiction'] })

  const found = async (q: string) => {
    const response = await get(app, cookie, `q=${encodeURIComponent(q)}`)
    return (response.json() as BookListResponse).books.map((book) => book.title)
  }

  assert.deepEqual(await found('sebald'), ['Austerlitz'])
  assert.deepEqual(await found('memory'), ['Austerlitz'])

  /* nothing renames a person or a tag yet; the triggers are what make the
     index exact for whoever adds that route (ADR-0046) */
  db.prepare("update person set name = 'Winfried Georg Sebald'").run()
  db.prepare("update tag set name = 'Memory Lane' where name = 'Memory'").run()

  assert.deepEqual(await found('sebald'), ['Austerlitz'], 'the new name matches')
  assert.deepEqual(await found('memory lane'), ['Austerlitz'])
  assert.deepEqual(await found('winfried'), ['Austerlitz'])
})

test('format, genre and needsReview narrow the same query the count reports', async () => {
  const { app, db, cookie } = setup()

  seed(db, { title: 'A PDF', format: 'pdf', genres: ['fiction'] })
  seed(db, { title: 'An EPUB', format: 'epub', genres: ['fantasy'] })
  seed(db, { title: 'An AZW3', format: 'azw3', genres: ['fiction'] })
  seed(db, { title: 'Untitled scan', needsReview: true, genres: ['history'] })

  const pdf = (await get(app, cookie, 'format=pdf')).json() as BookListResponse
  assert.deepEqual(
    pdf.books.map((book) => book.title),
    ['A PDF'],
  )
  assert.equal(pdf.total, 1)

  const fantasy = (await get(app, cookie, 'genre=fantasy')).json() as BookListResponse
  assert.deepEqual(
    fantasy.books.map((book) => book.title),
    ['An EPUB'],
  )

  const review = (await get(app, cookie, 'needsReview=true')).json() as BookListResponse
  assert.deepEqual(
    review.books.map((book) => book.title),
    ['Untitled scan'],
  )

  /* `false` means "the books that do not need review", not "no filter": the
     schema advertises a boolean, so both values have to mean something */
  const clean = (await get(app, cookie, 'needsReview=false')).json() as BookListResponse
  assert.deepEqual(
    clean.books.map((book) => book.title).sort(),
    ['A PDF', 'An AZW3', 'An EPUB'],
  )
  assert.equal(clean.total, 3)

  /* filters compose, and the cursor stays a page inside the filtered set */
  const fiction = (await get(app, cookie, 'genre=fiction&limit=1')).json() as BookListResponse
  assert.equal(fiction.total, 2)
  assert.equal(fiction.books.length, 1)
  assert.ok(fiction.nextCursor)

  const second = (
    await get(app, cookie, `genre=fiction&limit=1&cursor=${fiction.nextCursor}`)
  ).json() as BookListResponse
  assert.equal(second.books.length, 1)
  assert.notEqual(second.books[0].id, fiction.books[0].id)

  /* the chip row is the library's genres, not the filtered set's */
  assert.deepEqual(pdf.genres, GENRES.filter((name) => ['fiction', 'fantasy', 'history'].includes(name)))
})

test('the rail is the same query sorted by the progress clock', async () => {
  const { app, db, cookie } = setup()

  /* Seven on the go is one more than the plank holds, so the fast path's own
     size cannot coincide with the library's count. Two of them carry a genre
     and the finished book carries a third: a fall-through to the full-library
     scans would answer 7 as the total, 7 KiB as the bytes and a chip row that
     is not empty. */
  const onTheGo = Array.from({ length: 7 }, (_, index) =>
    seed(db, {
      title: `Reading ${index}`,
      fraction: 0.1 + index * 0.1,
      readAt: Date.UTC(2025, 1, 1) + index * 86_400_000,
      genres: index === 0 ? ['fiction'] : index === 1 ? ['history'] : [],
    }),
  )
  seed(db, { title: 'Finished', fraction: 1, readAt: Date.UTC(2025, 2, 1), genres: ['fantasy'] })
  seed(db, { title: 'Never opened' })

  const response = await get(app, cookie, 'sort=reading&limit=6')
  assert.equal(response.statusCode, 200)
  const page = response.json() as BookListResponse

  /* the plank takes the six most recently read of the seven */
  assert.deepEqual(
    page.books.map((book) => book.title),
    ['Reading 6', 'Reading 5', 'Reading 4', 'Reading 3', 'Reading 2', 'Reading 1'],
  )
  assert.deepEqual(
    page.books.map((book) => book.id),
    [...onTheGo.slice(1)].reverse().map((book) => book.id),
  )
  assert.equal(page.nextCursor, null, 'the rail is fixed-size and never pages')

  /* the rail reads `books` only, so it does not pay for a full-library count or
     the genre facet: total is the plank's own six, the bytes are the plank's
     sum, and the facet it never draws is empty — not the library's 7 books,
     7 KiB and three genres */
  assert.equal(page.total, 6, 'the total is the plank, not the seven on the go')
  assert.equal(page.totalBytes, 6 * 1024, 'the bytes are the plank, not the seven on the go')
  assert.deepEqual(page.genres, [], 'the rail draws no chip row and pays for none')
})

/**
 * The request this ADR replaced: every row, every author, every tag, one JSON.
 * It is the measurement's baseline, not production code — nothing calls it.
 */
function unboundedCatalogue(db: Db) {
  const rows = db
    .prepare(
      `select b.id, b.title, b.format, b.size, b.added_at, b.title_source,
              b.cover_path, p.fraction, p.updated_at as read_at
         from book b
         left join progress p on p.book_id = b.id
        order by b.added_at desc, b.id desc`,
    )
    .all() as Array<{
    id: number
    title: string
    format: BookFormat
    size: number
    added_at: number
    title_source: string
    cover_path: string | null
    fraction: number | null
    read_at: number | null
  }>

  const authors = new Map<number, string[]>()
  const tags = new Map<number, { subjects: string[]; genres: string[] }>()

  for (const row of db
    .prepare(
      `select ba.book_id, p.name
         from book_author ba join person p on p.id = ba.person_id
        order by ba.position`,
    )
    .all() as Array<{ book_id: number; name: string }>) {
    const list = authors.get(row.book_id) ?? []
    list.push(row.name)
    authors.set(row.book_id, list)
  }

  for (const row of db
    .prepare(
      `select bt.book_id, t.name, t.kind
         from book_tag bt join tag t on t.id = bt.tag_id
        order by t.name collate nocase`,
    )
    .all() as Array<{ book_id: number; name: string; kind: string }>) {
    const list = tags.get(row.book_id) ?? { subjects: [], genres: [] }
    if (row.kind === 'genre') list.genres.push(row.name)
    else list.subjects.push(row.name)
    tags.set(row.book_id, list)
  }

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    authors: authors.get(row.id) ?? [],
    format: row.format,
    size: row.size,
    addedAt: row.added_at,
    hasCover: Boolean(row.cover_path),
    needsReview: row.title_source === 'filename' || (authors.get(row.id) ?? []).length === 0,
    subjects: tags.get(row.id)?.subjects ?? [],
    genres: tags.get(row.id)?.genres ?? [],
    progress: row.fraction,
    lastReadAt: row.read_at,
  }))
}

test('a seeded library: the page is bounded, the request is one page of work', async () => {
  const { app, db, cookie } = setup()

  const books = 3000
  const seeded = performance.now()
  for (let index = 0; index < books; index += 1) {
    seed(db, {
      title: `Measured book ${index}`,
      authors: [`Author ${index % 50}`],
      format: index % 3 === 0 ? 'pdf' : 'epub',
      genres: index % 10 === 0 ? ['fiction'] : ['history'],
      subjects: [`Subject ${index % 20}`],
    })
  }
  const seedMs = performance.now() - seeded

  const firstStart = performance.now()
  const first = await get(app, cookie)
  const firstMs = performance.now() - firstStart
  const page = first.json() as BookListResponse
  const pageBytes = first.rawPayload.length

  const wholeStart = performance.now()
  const everything = unboundedCatalogue(db)
  const wholeJson = JSON.stringify({ books: everything })
  const wholeMs = performance.now() - wholeStart

  const lastPageStart = performance.now()
  const lastPage = await get(app, cookie, `cursor=${page.nextCursor}`)
  const lastPageMs = performance.now() - lastPageStart

  const searchStart = performance.now()
  const search = await get(app, cookie, `q=${encodeURIComponent('measured book 1599')}`)
  const searchMs = performance.now() - searchStart
  const searchPage = search.json() as BookListResponse

  /* the shelf is a JSON payload a browser downloads: gzip is part of the contract,
     and it only reaches the API because its routes boot after `compress` */
  const compressed = await app.inject({
    method: 'GET',
    url: '/api/books?limit=60',
    headers: { cookie, 'accept-encoding': 'gzip' },
  })

  console.log(
    `library-pages measurement (${books} books, seeded in ${Math.round(seedMs)} ms):\n` +
      `  first page     ${page.books.length} books, ${(pageBytes / 1024).toFixed(1)} KiB, ${firstMs.toFixed(1)} ms\n` +
      `  second page    ${(lastPage.json() as BookListResponse).books.length} books, ${lastPageMs.toFixed(1)} ms\n` +
      `  search         ${searchPage.total} hits, ${(search.rawPayload.length / 1024).toFixed(1)} KiB, ${searchMs.toFixed(1)} ms\n` +
      `  page, gzipped  ${(compressed.rawPayload.length / 1024).toFixed(1)} KiB\n` +
      `  unbounded      ${everything.length} books, ${(wholeJson.length / 1024).toFixed(1)} KiB, ${wholeMs.toFixed(1)} ms`,
  )

  assert.equal(page.books.length, 60, 'the first request returns a bounded page')
  assert.equal(page.total, books)
  assert.ok(page.nextCursor)
  assert.equal(everything.length, books, 'the old shape returned every book')
  assert.equal(searchPage.total, 1, 'search is over the whole library, not the loaded page')

  /* the point of the change is payload, not a stopwatch: a page is at least an
   * order of magnitude smaller than the whole library it replaces */
  assert.ok(
    pageBytes * 10 < wholeJson.length,
    `a page (${pageBytes} B) must be far smaller than the unbounded response (${wholeJson.length} B)`,
  )

  assert.equal(compressed.statusCode, 200)
  assert.equal(compressed.headers['content-encoding'], 'gzip')
  assert.equal(compressed.headers.vary, 'accept-encoding')
  assert.ok(
    compressed.rawPayload.length * 3 < pageBytes,
    `sixty books gzip to ${compressed.rawPayload.length} B, from ${pageBytes} B`,
  )
})
