import type { BookFormat, Genre } from '../../shared/books.ts'

export type CoverImage = {
  data: Buffer
  mime: string
  /** without the dot: `jpg`, `png`, `webp`… */
  extension: string
}

/** What an importer can learn from a file. Every field may be missing. */
export type ExtractedMetadata = {
  title: string | null
  authors: string[]
  subjects: string[]
  /** derived from `subjects` through the rule table; never edited from the file */
  genres: Genre[]
  language: string | null
  cover: CoverImage | null
}

export function emptyMetadata(): ExtractedMetadata {
  return { title: null, authors: [], subjects: [], genres: [], language: null, cover: null }
}

export type ImportResult = ExtractedMetadata & {
  format: BookFormat
}
