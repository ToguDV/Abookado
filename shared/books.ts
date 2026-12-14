/**
 * Wire types for the catalogue. `server/` and `app/` both import this file;
 * it must stay free of Node and DOM APIs.
 */

export type BookFormat = 'epub' | 'pdf' | 'azw3'

/**
 * A book at 99.5% is finished often enough: the continue-reading rail is for
 * what is still open, and the server applies the same threshold as the client
 * did before the rail became a query (ADR-0039).
 */
export const FINISHED_FRACTION = 0.995

/**
 * The closed set of genres, in canonical order. A genre is never free text: the
 * importer derives it from a book file's subjects and the owner may pick it by
 * hand. Subjects stay the imported, free-text kind.
 */
export const GENRES = [
  'fiction',
  'nonfiction',
  'fantasy',
  'science-fiction',
  'mystery',
  'thriller',
  'romance',
  'horror',
  'historical-fiction',
  'poetry',
  'drama',
  'biography',
  'history',
  'philosophy',
  'science',
  'technology',
  'business',
  'self-help',
  'reference',
  'children',
] as const

export type Genre = (typeof GENRES)[number]

const GENRE_SET: ReadonlySet<string> = new Set(GENRES)

export function isGenre(value: string): value is Genre {
  return GENRE_SET.has(value)
}

/** `science-fiction` reads `Science Fiction`, `self-help` reads `Self Help`. */
export function genreLabel(genre: Genre): string {
  return genre
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

/**
 * The widths the cover route will render, in pixels: the ladder a `srcset`
 * offers and the only values `?w=` accepts (ADR-0053).
 *
 * Four rungs cover every box the interface draws — 80 CSS px in the edit form,
 * 128 in the drawer, 117–141 on the shelf — at a device pixel ratio of one to
 * three, the furthest of them 1.4× wider than the box it is painted into. The
 * list is a contract, not a preference: the client builds URLs from it, the
 * server rejects anything else, and the memo of rendered jackets is keyed by
 * it.
 */
export const COVER_WIDTHS = [128, 192, 320, 448] as const

export type CoverWidth = (typeof COVER_WIDTHS)[number]

const COVER_WIDTH_SET: ReadonlySet<number> = new Set(COVER_WIDTHS)

/** A query string is text: `?w=192` is on the ladder, `?w=200` is not. */
export function isCoverWidth(value: number): value is CoverWidth {
  return COVER_WIDTH_SET.has(value)
}

export type BookSummary = {
  id: number
  title: string
  /** in the order the file lists them; empty when the file had none */
  authors: string[]
  format: BookFormat
  /** bytes on disk */
  size: number
  /** Unix epoch milliseconds */
  addedAt: number
  /** The book has a jacket: the file's own, or the owner's image over it. */
  hasCover: boolean
  /**
   * Which jacket the cover route answers with, `0` being the one imported from
   * the file. The client puts it in the URL because a browser may hold a cover
   * in its HTTP cache (private, max-age=86400, ETag-revalidated) under one
   * address: a replaced image has to be a new one (ADR-0044).
   */
  coverVersion: number
  /** The jacket on screen is the owner's image, not the file's cover. */
  coverCustom: boolean
  /** The file did not carry a title or an author; the owner should fix it. */
  needsReview: boolean
  subjects: string[]
  /** the closed set, chosen by the owner; empty when the owner has not picked one */
  genres: Genre[]
  /** 0–1 position from the last accepted reading write; `null` when never opened */
  progress: number | null
  /** Unix epoch milliseconds of that write; `null` when never opened */
  lastReadAt: number | null
}

export type BookDetail = BookSummary & {
  originalName: string
  language: string | null
  updatedAt: number
}

export type BookSort = 'added' | 'reading'

/**
 * What `GET /api/books` accepts. The cursor is opaque: the server mints it and
 * only the server reads it, so the client never builds one.
 */
export type BookListQuery = {
  /** free text over title, authors, subjects and genres, folded */
  q?: string
  format?: BookFormat
  genre?: Genre
  /** only books whose title or author the importer had to guess */
  needsReview?: boolean
  /** `added` (the shelf) or `reading` (the continue-reading rail) */
  sort?: BookSort
  cursor?: string
  limit?: number
}

export type BookListResponse = {
  books: BookSummary[]
  /** keyset cursor for the next page; `null` when this is the last one */
  nextCursor: string | null
  /** how many books match the query, not how many this page carries; the
   * `sort=reading` rail answers its own length (ADR-0039) */
  total: number
  /** bytes on disk of every matching book — of the rail's own rows for
   * `sort=reading` */
  totalBytes: number
  /** every genre the library carries, in canonical order: the shelf's chip row;
   * empty for `sort=reading`, which draws none (ADR-0039) */
  genres: Genre[]
}

export type BookResponse = {
  book: BookDetail
}

export type UploadBookResponse = {
  book: BookDetail
  /** The bytes were already in the library; nothing new was written. */
  duplicate: boolean
}

/**
 * What `PUT /api/books/:id/cover` carries besides the image: the `coverVersion`
 * the client believes is in force. A write naming a version the row no longer
 * has is refused with `409 cover_conflict` instead of applied, so an upload
 * cannot displace a jacket it never saw (ADR-0080). Omitted — the field is
 * optional on purpose — the write is unconditional, which is what a client
 * that predates it sends.
 */
export type CoverWriteQuery = {
  coverVersion?: number
}

export type UpdateBookRequest = {
  title?: string
  /** Replaces the list; `[]` removes every author. */
  authors?: string[]
  subjects?: string[]
  /** Replaces the list; `[]` removes every genre. */
  genres?: Genre[]
}

export type BookErrorCode =
  | 'unauthorized'
  | 'not_found'
  | 'invalid_request'
  | 'missing_file'
  | 'unsupported_format'
  | 'unsupported_image'
  | 'cover_conflict'
  | 'file_too_large'
  | 'body_too_large'
  | 'server_error'

export type BookErrorBody = {
  error: BookErrorCode
}
