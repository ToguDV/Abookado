/**
 * Wire types for the catalogue. `server/` and `app/` both import this file;
 * it must stay free of Node and DOM APIs.
 */

export type BookFormat = 'epub' | 'pdf' | 'azw3'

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
  hasCover: boolean
  /** The file did not carry a title or an author; the owner should fix it. */
  needsReview: boolean
  subjects: string[]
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

export type BookListResponse = {
  books: BookSummary[]
}

export type BookResponse = {
  book: BookDetail
}

export type UploadBookResponse = {
  book: BookDetail
  /** The bytes were already in the library; nothing new was written. */
  duplicate: boolean
}

export type UpdateBookRequest = {
  title?: string
  /** Replaces the list; `[]` removes every author. */
  authors?: string[]
  subjects?: string[]
}

export type BookErrorCode =
  | 'unauthorized'
  | 'not_found'
  | 'invalid_request'
  | 'missing_file'
  | 'unsupported_format'
  | 'file_too_large'
  | 'body_too_large'
  | 'server_error'

export type BookErrorBody = {
  error: BookErrorCode
}
