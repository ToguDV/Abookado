import {
  FINISHED_FRACTION,
  GENRES,
  isGenre,
  type BookDetail,
  type BookFormat,
  type BookListQuery,
  type BookListResponse,
  type BookSummary,
  type Genre,
} from '../../shared/books.ts'
import { foldForSearch } from '../../shared/search.ts'
import type { Db } from '../db.ts'

type BookRow = {
  id: number
  title: string
  format: BookFormat
  path: string
  size: number
  hash: string
  original_name: string
  language: string | null
  cover_path: string | null
  cover_mime: string | null
  custom_cover_path: string | null
  custom_cover_mime: string | null
  cover_version: number
  title_source: 'file' | 'filename'
  added_at: number
  updated_at: number
  /* from the progress join; null when the book was never opened */
  fraction: number | null
  read_at: number | null
}

export type NewBook = {
  title: string
  authors: string[]
  format: BookFormat
  path: string
  size: number
  hash: string
  originalName: string
  language: string | null
  coverPath: string | null
  coverMime: string | null
  /** `filename` when the file carried no title and we used the file name. */
  titleSource: 'file' | 'filename'
  subjects: string[]
  genres: Genre[]
  now?: number
}

export type BookPatch = {
  title?: string
  authors?: string[]
  subjects?: string[]
  genres?: Genre[]
}

const BOOK_SELECT = `
  select b.id, b.title, b.format, b.path, b.size, b.hash, b.original_name, b.language,
         b.cover_path, b.cover_mime, b.custom_cover_path, b.custom_cover_mime, b.cover_version,
         b.title_source, b.added_at, b.updated_at,
         p.fraction, p.updated_at as read_at
    from book b
    left join progress p on p.book_id = b.id
`

/** "Isaac Asimov" → "Asimov, Isaac"; already inverted names are left alone. */
export function sortName(name: string): string {
  const trimmed = name.replace(/\s+/g, ' ').trim()
  if (!trimmed.includes(' ') || trimmed.includes(',')) return trimmed

  const parts = trimmed.split(' ')
  const last = parts.pop() as string
  return `${last}, ${parts.join(' ')}`
}

function ensurePerson(db: Db, name: string, now: number): number {
  db.prepare(
    'insert or ignore into person (name, sort_name, created_at) values (?, ?, ?)',
  ).run(name, sortName(name), now)

  const row = db.prepare('select id from person where name = ?').get(name) as { id: number }
  return row.id
}

function authorsByBook(db: Db, bookIds: number[]): Map<number, string[]> {
  const map = new Map<number, string[]>()
  if (bookIds.length === 0) return map

  /* one page is at most `PAGE_SIZE_MAX` ids, well inside SQLite's variable limit */
  const placeholders = bookIds.map(() => '?').join(', ')
  const rows = db
    .prepare(
      `select ba.book_id, p.name
         from book_author ba
         join person p on p.id = ba.person_id
        where ba.book_id in (${placeholders})
        order by ba.position`,
    )
    .all(...bookIds) as Array<{ book_id: number; name: string }>

  for (const row of rows) {
    const list = map.get(row.book_id) ?? []
    list.push(row.name)
    map.set(row.book_id, list)
  }
  return map
}

/** Both tag kinds a book carries, read in one query. */
export type BookTags = {
  subjects: string[]
  genres: Genre[]
}

const GENRE_ORDER = new Map<string, number>(GENRES.map((genre, index) => [genre, index]))

/**
 * Subjects keep the file's wording and their case-insensitive alphabetical order;
 * genres are a closed set and come back in `GENRES` order, so the wire is stable.
 */
function tagsByBook(db: Db, bookIds: number[]): Map<number, BookTags> {
  const map = new Map<number, BookTags>()
  if (bookIds.length === 0) return map

  const placeholders = bookIds.map(() => '?').join(', ')
  const rows = db
    .prepare(
      `select bt.book_id, t.name, t.kind
         from book_tag bt
         join tag t on t.id = bt.tag_id
        where bt.book_id in (${placeholders})
        order by t.name collate nocase`,
    )
    .all(...bookIds) as Array<{ book_id: number; name: string; kind: string }>

  for (const row of rows) {
    const tags = map.get(row.book_id) ?? { subjects: [], genres: [] }
    map.set(row.book_id, tags)

    if (row.kind === 'genre') {
      /* a tag row could name something outside the set; the wire only carries genres */
      if (isGenre(row.name)) tags.genres.push(row.name)
    } else {
      tags.subjects.push(row.name)
    }
  }

  for (const tags of map.values()) {
    tags.genres.sort((a, b) => (GENRE_ORDER.get(a) ?? 0) - (GENRE_ORDER.get(b) ?? 0))
  }

  return map
}

function toSummary(row: BookRow, authors: string[], tags: BookTags): BookSummary {
  /* a path without its type is not a jacket the route can answer with */
  const custom = Boolean(row.custom_cover_path && row.custom_cover_mime)

  return {
    id: row.id,
    title: row.title,
    authors,
    format: row.format,
    size: row.size,
    addedAt: row.added_at,
    /* the owner's image wins, and the file's cover is still there underneath */
    hasCover: custom || Boolean(row.cover_path),
    coverVersion: row.cover_version,
    coverCustom: custom,
    needsReview: row.title_source === 'filename' || authors.length === 0,
    subjects: tags.subjects,
    genres: tags.genres,
    progress: row.fraction,
    lastReadAt: row.read_at,
  }
}

function toDetail(row: BookRow, authors: string[], tags: BookTags): BookDetail {
  return {
    ...toSummary(row, authors, tags),
    originalName: row.original_name,
    language: row.language,
    updatedAt: row.updated_at,
  }
}

const noTags = (): BookTags => ({ subjects: [], genres: [] })

/** The shelf's default page: enough to fill a tall window, small enough to be one cheap response. */
export const PAGE_SIZE_DEFAULT = 60
/** The most a single request may ask for, whatever `limit` it sends (ADR-0039). */
export const PAGE_SIZE_MAX = 200

export type BookCursor = { addedAt: number; id: number }

/** Everything the list query accepts, with the cursor decoded. */
export type BookQuery = Omit<BookListQuery, 'cursor'> & { after?: BookCursor | null }

/** Opaque on purpose: the order it points into is the server's business (ADR-0039). */
export function encodeCursor(cursor: BookCursor): string {
  return Buffer.from(`${cursor.addedAt}:${cursor.id}`, 'utf8').toString('base64url')
}

/** A malformed cursor is `null`, so the route can answer `400` instead of page two of nowhere. */
export function decodeCursor(value: string): BookCursor | null {
  const match = /^(\d{1,15}):(\d{1,15})$/.exec(
    Buffer.from(value, 'base64url').toString('utf8'),
  )
  if (!match) return null

  const addedAt = Number(match[1])
  const id = Number(match[2])
  return Number.isSafeInteger(addedAt) && id > 0 ? { addedAt, id } : null
}

/** `%` and `_` are literal characters in a title, not wildcards. */
function likePattern(value: string): string {
  return `%${foldForSearch(value).replace(/[\\%_]/g, (char) => `\\${char}`)}%`
}

/** Shortest needle the trigram index can answer; below it, LIKE over the same rows. */
const FTS_MIN_NEEDLE = 3

/**
 * An FTS5 phrase, which is what `includes` means on the client: quoted so a
 * space stays part of the substring instead of becoming an AND, and with the
 * one character the query language reserves doubled.
 */
function ftsPhrase(folded: string): string {
  return `"${folded.replaceAll('"', '""')}"`
}

function pageSize(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return PAGE_SIZE_DEFAULT
  return Math.min(PAGE_SIZE_MAX, Math.max(1, Math.trunc(limit)))
}

/**
 * One page of the shelf, newest first. The cursor is a keyset over
 * `(added_at desc, id desc)`, so a page costs the same whether it is the first
 * or the hundredth and an import at the top cannot shift a page under a reader
 * (ADR-0039). The rail is the same query sorted by the progress clock.
 */
export function listBooks(db: Db, query: BookQuery = {}): BookListResponse {
  const filters: string[] = []
  const filterValues: unknown[] = []

  /* A needle is answered by `book_search` (migration 11): the folded title,
   * authors and both tag spellings materialised once, indexed with the trigram
   * tokenizer so the cost is the rows that match and not the rows that exist.
   * The predicate it replaces folded every title, author and tag per request
   * through the JavaScript `fold`, so no index could ever be used (ADR-0046). */
  const folded = foldForSearch(query.q ?? '')
  if (folded) {
    /* code points, not UTF-16 units: the tokenizer counts characters, so two
     * emoji are two characters and belong in the fallback */
    if ([...folded].length < FTS_MIN_NEEDLE) {
      /* a trigram index cannot answer fewer than three characters. This is
       * still a scan of the library — the win is that the comparison happens
       * against pre-folded columns instead of a JavaScript `fold` per row */
      const pattern = likePattern(folded)
      filters.push(`b.id in (
        select rowid from book_search
         where title like ? escape '\\'
            or authors like ? escape '\\'
            or tags like ? escape '\\'
            or tags_spaced like ? escape '\\'
      )`)
      filterValues.push(pattern, pattern, pattern, pattern)
    } else {
      filters.push('b.id in (select rowid from book_search where book_search match ?)')
      filterValues.push(ftsPhrase(folded))
    }
  }

  if (query.format) {
    filters.push('b.format = ?')
    filterValues.push(query.format)
  }

  if (query.genre) {
    filters.push(`exists (
      select 1 from book_tag bt
        join tag t on t.id = bt.tag_id
       where bt.book_id = b.id and t.kind = 'genre' and t.name = ?
    )`)
    filterValues.push(query.genre)
  }

  /* `false` is a filter too: "the books that do not need review" — the shape
     the schema advertises, not "no filter at all" */
  if (query.needsReview === true) {
    filters.push(`(b.title_source = 'filename'
      or not exists (select 1 from book_author ba where ba.book_id = b.id))`)
  } else if (query.needsReview === false) {
    filters.push(`(b.title_source <> 'filename'
      and exists (select 1 from book_author ba where ba.book_id = b.id))`)
  }

  const reading = query.sort === 'reading'
  if (reading) {
    filters.push('p.fraction is not null and p.fraction < ?')
    filterValues.push(FINISHED_FRACTION)
  }

  const limit = pageSize(query.limit)

  /* the rail is fixed-size and never pages, so a cursor means nothing there */
  const after = reading ? null : (query.after ?? null)
  const where = [...filters]
  const values = [...filterValues]
  if (after) {
    where.push('(b.added_at < ? or (b.added_at = ? and b.id < ?))')
    values.push(after.addedAt, after.addedAt, after.id)
  }

  const clause = where.length > 0 ? `where ${where.join(' and ')}` : ''
  const order = reading
    ? 'order by p.updated_at desc, b.id desc'
    : 'order by b.added_at desc, b.id desc'

  /* one row beyond the page answers "is there another page" without a second count */
  const rows = db
    .prepare(`${BOOK_SELECT} ${clause} ${order} limit ?`)
    .all(...values, reading ? limit : limit + 1) as BookRow[]

  const hasMore = !reading && rows.length > limit
  const pageRows = hasMore ? rows.slice(0, limit) : rows

  const ids = pageRows.map((row) => row.id)
  const authors = authorsByBook(db, ids)
  const tags = tagsByBook(db, ids)
  const books = pageRows.map((row) =>
    toSummary(row, authors.get(row.id) ?? [], tags.get(row.id) ?? noTags()),
  )

  const last = pageRows.at(-1)
  const nextCursor = hasMore && last ? encodeCursor({ addedAt: last.added_at, id: last.id }) : null

  /* The rail is six books on one plank: it reads `books` and nothing else, so
     it must not pay for the two full-library scans below on every shelf load
     (a count/sum and a distinct over every tag). Its own size answers `total`,
     and the chip row it never draws is empty (ADR-0039). */
  if (reading) {
    return {
      books,
      nextCursor,
      total: books.length,
      totalBytes: pageRows.reduce((sum, row) => sum + row.size, 0),
      genres: [],
    }
  }

  /* the count and the bytes are the filtered set, never the page: the header
   * above the shelf says how big the library is, not how much of it is loaded.
   * No join to `progress`: no filter reads it (the rail returns above), and it
   * was a primary-key probe per book on every shelf load. */
  const totals = db
    .prepare(
      `select count(*) as total, coalesce(sum(b.size), 0) as bytes
         from book b
        ${filters.length > 0 ? `where ${filters.join(' and ')}` : ''}`,
    )
    .get(...filterValues) as { total: number; bytes: number }

  /* the chip row is the library's genres, not the page's: a chip that only
   * appears after loading page two would be a discovery trap. Twelve genres
   * over every link in the catalogue: `exists` walks the tag table and probes
   * `book_tag(tag_id)` (migration 11) instead of scanning the links and sorting
   * them into a temp b-tree */
  const carried = db
    .prepare(
      `select t.name
         from tag t
        where t.kind = 'genre'
          and exists (select 1 from book_tag bt where bt.tag_id = t.id)`,
    )
    .all() as Array<{ name: string }>
  const carriedSet = new Set(carried.map((row) => row.name))

  return {
    books,
    nextCursor,
    total: totals.total,
    totalBytes: totals.bytes,
    genres: GENRES.filter((genre) => carriedSet.has(genre)),
  }
}

export function getBook(db: Db, id: number): BookDetail | null {
  const row = db.prepare(`${BOOK_SELECT} where b.id = ?`).get(id) as BookRow | undefined
  if (!row) return null

  return toDetail(
    row,
    authorsByBook(db, [id]).get(id) ?? [],
    tagsByBook(db, [id]).get(id) ?? noTags(),
  )
}

export function findBookByHash(db: Db, hash: string): BookDetail | null {
  const row = db.prepare(`${BOOK_SELECT} where b.hash = ?`).get(hash) as BookRow | undefined
  if (!row) return null

  return toDetail(
    row,
    authorsByBook(db, [row.id]).get(row.id) ?? [],
    tagsByBook(db, [row.id]).get(row.id) ?? noTags(),
  )
}

function replaceAuthors(db: Db, bookId: number, authors: string[], now: number): void {
  db.prepare('delete from book_author where book_id = ?').run(bookId)

  const link = db.prepare(
    'insert or ignore into book_author (book_id, person_id, position) values (?, ?, ?)',
  )
  authors.forEach((name, index) => {
    link.run(bookId, ensurePerson(db, name, now), index)
  })
}

type TagKind = 'subject' | 'genre'

/** Replaces the book's tags of one kind; the other kind is left untouched. */
function replaceTagsOfKind(
  db: Db,
  bookId: number,
  kind: TagKind,
  names: readonly string[],
): void {
  db.prepare(
    `delete from book_tag
      where book_id = ?
        and tag_id in (select id from tag where kind = ?)`,
  ).run(bookId, kind)

  const insertTag = db.prepare('insert or ignore into tag (name, kind) values (?, ?)')
  const selectTag = db.prepare('select id from tag where name = ? and kind = ?')
  const link = db.prepare('insert or ignore into book_tag (book_id, tag_id) values (?, ?)')

  for (const name of names) {
    insertTag.run(name, kind)
    const tag = selectTag.get(name, kind) as { id: number }
    link.run(bookId, tag.id)
  }
}

function replaceSubjects(db: Db, bookId: number, subjects: string[]): void {
  replaceTagsOfKind(db, bookId, 'subject', subjects)
}

function replaceGenres(db: Db, bookId: number, genres: Genre[]): void {
  replaceTagsOfKind(db, bookId, 'genre', genres)
}

export function insertBook(db: Db, input: NewBook): BookDetail {
  const now = input.now ?? Date.now()

  return db.transaction(() => {
    const result = db
      .prepare(
        `insert into book
           (title, format, path, size, hash, original_name, language,
            cover_path, cover_mime, title_source, added_at, updated_at)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.title,
        input.format,
        input.path,
        input.size,
        input.hash,
        input.originalName,
        input.language,
        input.coverPath,
        input.coverMime,
        input.titleSource,
        now,
        now,
      )

    const id = Number(result.lastInsertRowid)
    replaceAuthors(db, id, input.authors, now)
    replaceSubjects(db, id, input.subjects)
    replaceGenres(db, id, input.genres)

    return getBook(db, id) as BookDetail
  })()
}

export function updateBook(
  db: Db,
  id: number,
  patch: BookPatch,
  now = Date.now(),
): BookDetail | null {
  return db.transaction(() => {
    const existing = db.prepare('select id from book where id = ?').get(id)
    if (!existing) return null

    const assignments: string[] = []
    const values: unknown[] = []

    if (patch.title !== undefined) {
      assignments.push('title = ?', "title_source = 'file'")
      values.push(patch.title)
    }

    if (assignments.length > 0) {
      assignments.push('updated_at = ?')
      values.push(now)
      db.prepare(`update book set ${assignments.join(', ')} where id = ?`).run(...values, id)
    }

    if (patch.authors !== undefined) replaceAuthors(db, id, patch.authors, now)
    if (patch.subjects !== undefined) replaceSubjects(db, id, patch.subjects)
    if (patch.genres !== undefined) replaceGenres(db, id, patch.genres)

    return getBook(db, id)
  })()
}

export type OwnerCover = { path: string; mime: string }

export type OwnerCoverWrite = {
  book: BookDetail
  /** the image the row named before this write; `null` when it named none */
  previous: string | null
  /** `false` when `expectVersion` did not match: nothing was written */
  stored: boolean
}

/**
 * Points the book at the owner's image and bumps the version the URL carries.
 * `previous` is the image this one replaces, so the route can delete it once the
 * new file is on disk. The imported cover is never touched (ADR-0044).
 *
 * `expectVersion` is the precondition: when the row's version is not the one the
 * caller read, nothing is written and `stored` is `false`. The read and the
 * update are the same transaction, so a second writer cannot slip between them —
 * without it a background paint of a PDF's page one lands after the owner's own
 * image and takes its file with it (ADR-0080).
 */
export function setOwnerCover(
  db: Db,
  id: number,
  cover: OwnerCover,
  options: { expectVersion?: number; now?: number } = {},
): OwnerCoverWrite | null {
  const now = options.now ?? Date.now()

  return db.transaction(() => {
    const row = db
      .prepare('select custom_cover_path, cover_version from book where id = ?')
      .get(id) as { custom_cover_path: string | null; cover_version: number } | undefined
    if (!row) return null

    if (options.expectVersion !== undefined && options.expectVersion !== row.cover_version) {
      return { book: getBook(db, id) as BookDetail, previous: null, stored: false }
    }

    db.prepare(
      `update book
          set custom_cover_path = ?, custom_cover_mime = ?, cover_version = cover_version + 1,
              updated_at = ?
        where id = ?`,
    ).run(cover.path, cover.mime, now, id)

    return { book: getBook(db, id) as BookDetail, previous: row.custom_cover_path, stored: true }
  })()
}

/**
 * Drops the owner's image; the file's own cover, if any, is what the cover
 * route answers with again. The version still moves: a cached rendering of the
 * image must not outlive its removal.
 */
export function clearOwnerCover(
  db: Db,
  id: number,
  now = Date.now(),
): { book: BookDetail; removed: string | null } | null {
  return db.transaction(() => {
    const row = db
      .prepare('select custom_cover_path from book where id = ?')
      .get(id) as { custom_cover_path: string | null } | undefined
    if (!row) return null

    /* nothing to remove is the state the caller asked for: no version, no write */
    if (!row.custom_cover_path) return { book: getBook(db, id) as BookDetail, removed: null }

    db.prepare(
      `update book
          set custom_cover_path = null, custom_cover_mime = null, cover_version = cover_version + 1,
              updated_at = ?
        where id = ?`,
    ).run(now, id)

    return { book: getBook(db, id) as BookDetail, removed: row.custom_cover_path }
  })()
}

export type DeletedBook = {
  path: string
  coverPath: string | null
  customCoverPath: string | null
}

export function deleteBook(db: Db, id: number): DeletedBook | null {
  return db.transaction(() => {
    const row = db
      .prepare('select path, cover_path, custom_cover_path from book where id = ?')
      .get(id) as
      | { path: string; cover_path: string | null; custom_cover_path: string | null }
      | undefined
    if (!row) return null

    db.prepare('delete from book where id = ?').run(id)
    /* authors and tags (subjects, genres) are shared between books; drop the unreferenced ones */
    db.prepare(
      'delete from tag where id not in (select tag_id from book_tag)',
    ).run()
    db.prepare(
      'delete from person where id not in (select person_id from book_author)',
    ).run()

    return { path: row.path, coverPath: row.cover_path, customCoverPath: row.custom_cover_path }
  })()
}

export type BookFile = {
  path: string
  size: number
  hash: string
  format: BookFormat
  originalName: string
}

/** The content hash names a book's files: the cover route needs it before it writes. */
export function getBookHash(db: Db, id: number): string | null {
  const row = db.prepare('select hash from book where id = ?').get(id) as
    | { hash: string }
    | undefined
  return row?.hash ?? null
}

/**
 * The file route needs the bytes' metadata only, never the authors or subjects.
 */
export function getFile(db: Db, id: number): BookFile | null {
  const row = db
    .prepare('select path, size, hash, format, original_name from book where id = ?')
    .get(id) as
    | { path: string; size: number; hash: string; format: BookFormat; original_name: string }
    | undefined

  if (!row) return null
  return {
    path: row.path,
    size: row.size,
    hash: row.hash,
    format: row.format,
    originalName: row.original_name,
  }
}

export function getCover(
  db: Db,
  id: number,
): { path: string; mime: string; tag: string } | null {
  const row = db
    .prepare(
      `select cover_path, cover_mime, custom_cover_path, custom_cover_mime, cover_version, hash
         from book where id = ?`,
    )
    .get(id) as
    | {
        cover_path: string | null
        cover_mime: string | null
        custom_cover_path: string | null
        custom_cover_mime: string | null
        cover_version: number
        hash: string
      }
    | undefined

  if (!row) return null

  const custom = Boolean(row.custom_cover_path && row.custom_cover_mime)
  const path = custom ? row.custom_cover_path : row.cover_path
  const mime = custom ? row.custom_cover_mime : row.cover_mime
  if (!path || !mime) return null

  /* The version is in the tag as well as the URL: a conditional request must
     never be answered `304` for a jacket that changed (ADR-0044). A rendition
     of the jacket appends its width to the same tag, so it is covered by the
     same rule (ADR-0053). */
  return { path, mime, tag: `${row.hash}-cover-${row.cover_version}` }
}
