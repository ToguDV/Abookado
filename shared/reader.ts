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
  /**
   * A v4 UUID minted by the client that created the annotation, because a
   * highlight can be made with no network and needs an identity before it can
   * be sent (ADR-0037). The server stores it verbatim.
   */
  id: string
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
  /**
   * An opaque cursor for the next page, or `null` when this one is the last.
   * The list used to be every row the book had; a device that replays an
   * offline queue can make that a large answer (ADR-0047).
   */
  nextCursor: string | null
}

export type AnnotationResponse = {
  annotation: ReaderAnnotation
}

export type CreateAnnotationRequest = {
  /**
   * Minted at creation, so a queued create can be replayed: the server stores
   * the first one and a duplicate lands on the same row. Omitted by an older
   * shell, in which case the server mints it.
   */
  id?: string
  kind: AnnotationKind
  cfi: string
  excerpt?: string
  note?: string
  color?: AnnotationColor
  /**
   * When the client created it, in ms. It orders the list and is what the
   * drawer shows, so a highlight made offline is not dated the day it synced.
   * It is also what a tombstone is compared against: a create captured before
   * the delete already recorded for this id is refused with `409` and the id
   * stays deleted, so a replayed queue entry cannot resurrect it (ADR-0040).
   */
  createdAt?: number
}

export type UpdateAnnotationRequest = {
  /** `null` or an empty string clears the note. */
  note?: string | null
  color?: AnnotationColor
}

/**
 * `DELETE /api/books/:id/annotations/:annotationId` takes the moment the client
 * removed the annotation, because a delete is a tombstone ordered against a
 * create another device may replay later (ADR-0040). Absent — or a `null` the
 * route's schema coerces from an empty `?deletedAt=` — means now, which is what
 * an older shell means. The route answers `204` whether the row was live or
 * already a tombstone, so a replayed delete is not an error.
 */
export type DeleteAnnotationQuery = {
  deletedAt?: number | null
}
