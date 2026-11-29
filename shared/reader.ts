/**
 * Wire types for reading progress and annotations. `server/` and `app/` both
 * import this file; it must stay free of Node and DOM APIs.
 */

export type ReadingProgress = {
  bookId: number
  /** A CFI that only means something inside this book. */
  cfi: string
  /** 0–1 across the whole document. */
  fraction: number
  /** Spine section (EPUB) or page index (PDF). */
  section: number
  updatedAt: number
}

export type ProgressResponse = {
  progress: ReadingProgress | null
  /** PUT only: false when an older capture time was refused; absent elsewhere. */
  applied?: boolean
}

export type SaveProgressRequest = {
  cfi: string
  fraction: number
  section: number
  /**
   * When the client captured the position, in ms. It orders writes against the
   * stored one; the server keeps its own clock in `updatedAt`.
   * Omitted by older clients, which fall back to last-write-wins.
   */
  updatedAt?: number
}

export type AnnotationKind = 'bookmark' | 'highlight' | 'note'
export type AnnotationColor = 'moss' | 'sage' | 'sand' | 'opal'

export type ReaderAnnotation = {
  id: number
  bookId: number
  kind: AnnotationKind
  /** A CFI that only means something inside this book. */
  cfi: string
  /** The selected passage, verbatim and capped. */
  excerpt: string | null
  note: string | null
  color: AnnotationColor
  createdAt: number
  updatedAt: number
}

export type AnnotationListResponse = {
  annotations: ReaderAnnotation[]
}

export type AnnotationResponse = {
  annotation: ReaderAnnotation
}

export type CreateAnnotationRequest = {
  kind: AnnotationKind
  cfi: string
  excerpt?: string
  note?: string
  color?: AnnotationColor
}

export type UpdateAnnotationRequest = {
  /** `null` or an empty string clears the note. */
  note?: string | null
  color?: AnnotationColor
}
