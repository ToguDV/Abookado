import {
  GENRES,
  isGenre,
  type BookDetail,
  type BookFormat,
  type BookSummary,
  type Genre,
} from '../../shared/books.ts'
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
         b.cover_path, b.cover_mime, b.title_source, b.added_at, b.updated_at,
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

  const rows = db
    .prepare(
      `select ba.book_id, p.name
         from book_author ba
         join person p on p.id = ba.person_id
        order by ba.position`,
    )
    .all() as Array<{ book_id: number; name: string }>

  const wanted = new Set(bookIds)
  for (const row of rows) {
    if (!wanted.has(row.book_id)) continue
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

  /* one query for the whole list: no `in (...)` placeholder limit as the library grows */
  const rows = db
    .prepare(
      `select bt.book_id, t.name, t.kind
         from book_tag bt
         join tag t on t.id = bt.tag_id
        order by t.name collate nocase`,
    )
    .all() as Array<{ book_id: number; name: string; kind: string }>

  const wanted = new Set(bookIds)
  for (const row of rows) {
    if (!wanted.has(row.book_id)) continue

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
  return {
    id: row.id,
    title: row.title,
    authors,
    format: row.format,
    size: row.size,
    addedAt: row.added_at,
    hasCover: Boolean(row.cover_path),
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

export function listBooks(db: Db): BookSummary[] {
  const rows = db
    .prepare(`${BOOK_SELECT} order by b.added_at desc, b.id desc`)
    .all() as BookRow[]

  const ids = rows.map((row) => row.id)
  const authors = authorsByBook(db, ids)
  const tags = tagsByBook(db, ids)

  return rows.map((row) =>
    toSummary(row, authors.get(row.id) ?? [], tags.get(row.id) ?? noTags()),
  )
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

export type DeletedBook = {
  path: string
  coverPath: string | null
}

export function deleteBook(db: Db, id: number): DeletedBook | null {
  return db.transaction(() => {
    const row = db
      .prepare('select path, cover_path from book where id = ?')
      .get(id) as { path: string; cover_path: string | null } | undefined
    if (!row) return null

    db.prepare('delete from book where id = ?').run(id)
    /* authors and tags (subjects, genres) are shared between books; drop the unreferenced ones */
    db.prepare(
      'delete from tag where id not in (select tag_id from book_tag)',
    ).run()
    db.prepare(
      'delete from person where id not in (select person_id from book_author)',
    ).run()

    return { path: row.path, coverPath: row.cover_path }
  })()
}

export type BookFile = {
  path: string
  size: number
  hash: string
  format: BookFormat
  originalName: string
}

/** The file route needs the bytes' metadata only, never the authors or subjects. */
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
): { path: string; mime: string; etag: string } | null {
  const row = db
    .prepare('select cover_path, cover_mime, hash from book where id = ?')
    .get(id) as { cover_path: string | null; cover_mime: string | null; hash: string } | undefined

  if (!row?.cover_path || !row.cover_mime) return null
  return { path: row.cover_path, mime: row.cover_mime, etag: `"${row.hash}-cover"` }
}
