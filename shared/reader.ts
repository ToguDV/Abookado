/**
 * Wire types for reading progress and annotations. `server/` and `app/` both
 * import this file; it must stay free of Node and DOM APIs.
 *
 * A position is a foliate-js CFI, which is the one engine the product has left
 * (ADR-0007, ADR-0021, ADR-0095): the browser reader writes it and the desktop
 * shell loads that same reader, so the server stores an opaque string and no
 * client has to know which engine produced it.
 */

export type ReadingProgress = {
  bookId: number
  /**
   * The position, a CFI. Only meaningful inside this book: a CFI names nodes in
   * one document tree, and reusing one across books throws.
   */
  cfi: string
  /** 0–1 across the whole document. */
  fraction: number
  /**
   * The section the position sits in: the spine index for an EPUB, the page
   * index for a PDF. The reader writes foliate's `detail.section.current`
   * (ADR-0077).
   */
  section: number
  /** The server's clock when the row was written. */
  updatedAt: number
  /**
   * The resource the chapter of this position is, as the writer had it: foliate's
   * zip-root path (`OEBPS/text/ch3.xhtml`). A reader matches it as a resource —
   * decoded, suffix aside — never as a string, and it beats `section`, whose
   * ordinal is derived from the positions list (ADR-0087). Absent on a row no
   * client has rewritten since the column existed, and on a winning write that
   * carried none.
   */
  href?: string
  /**
   * Where inside that chapter the position sits, 0–1, measured on the chapter's
   * own resource (ADR-0089).
   *
   * `fraction` above is a whole-book measure, and a chapter's own fraction is
   * what lands the reader on the page rather than at the chapter's start; on a
   * long book the whole-book total alone cannot recover a page inside a chapter.
   *
   * Absent on a row written before the field existed, and on a PDF, whose
   * `section` is the page and which has no fraction of a chapter to report.
   */
  chapterFraction?: number
  /**
   * The client's capture time of the write that produced this row, when it
   * carried one. It is what another client compares against its own position
   * to decide which one is newer; absent on a legacy row.
   */
  capturedAt?: number
}

export type ProgressResponse = {
  progress: ReadingProgress | null
  /** PUT only: false when an older capture time was refused; absent elsewhere. */
  applied?: boolean
}

export type SaveProgressRequest = {
  /** The position string, a foliate CFI. */
  cfi: string
  fraction: number
  section: number
  /**
   * The chapter's resource, in the form the writer's engine has it: foliate's
   * zip-root path. A reader matches it as a resource instead of as a string
   * (ADR-0087). Omitted when the writer has none.
   */
  href?: string
  /**
   * Where inside that chapter this position sits, 0–1 (ADR-0089). Omitted when
   * the writer cannot measure one — a PDF, whose section is a page.
   */
  chapterFraction?: number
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
  /** The position, a CFI. Only meaningful inside this book. */
  cfi: string
  /** The selected passage, verbatim and capped. */
  excerpt: string | null
  note: string | null
  color: AnnotationColor
  createdAt: number
  updatedAt: number
  /**
   * The client's capture time of the write that last replaced this row's
   * content, when it carried one — a create's `createdAt` or an edit's
   * `updatedAt`. It orders a retried or re-sent edit against the row it would
   * overwrite: a client whose capture is older than this one adopts the row
   * instead of sending its copy (ADR-0078). Absent on a row written before the
   * capture was read back.
   */
  capturedAt?: number
}

export type AnnotationListResponse = {
  annotations: ReaderAnnotation[]
  /**
   * An opaque cursor for the next page, or `null` when this one is the last.
   * The list used to be every row the book had, and a book with thousands of
   * them made that a large answer (ADR-0047).
   */
  nextCursor: string | null
}

export type AnnotationResponse = {
  annotation: ReaderAnnotation
}

export type CreateAnnotationRequest = {
  /**
   * Minted at creation, so a retried create can be replayed: the server stores
   * the first one and a duplicate lands on the same row.
   */
  id?: string
  kind: AnnotationKind
  /** The position string, a CFI. */
  cfi: string
  excerpt?: string
  note?: string
  color?: AnnotationColor
  /**
   * When the client created it, in ms. It orders the list and is what the
   * drawer shows.
   * It is also what a tombstone is compared against: a create captured before
   * the delete already recorded for this id is refused with `409` and the id
   * stays deleted, so a retried create cannot resurrect it (ADR-0040); a
   * capture past the 24 h skew is clamped and, being a bound rather than a
   * time, never revives one (ADR-0082).
   */
  createdAt?: number
}

export type UpdateAnnotationRequest = {
  /** `null` or an empty string clears the note. */
  note?: string | null
  color?: AnnotationColor
  /**
   * When the client captured the edit, in ms. It orders the patch against the
   * row's stored content capture the way a position's `updatedAt` orders a
   * PUT, so an edit captured before another device's cannot overwrite it
   * (ADR-0078). Omitted by older clients, which fall back to last-write-wins.
   */
  updatedAt?: number
  /**
   * The `updatedAt` this client read for the row, in ms: the row version its
   * draft was written against. A patch whose base is older than the stored row
   * is a draft of content another device has already replaced — a dialog that
   * opens at 09:00 and saves at 10:05 must not overwrite a 10:00 edit whose
   * capture was never in its hands — so the server refuses it and answers the
   * stored row, which becomes the next attempt's base (ADR-0078). Omitted by
   * older clients, which keep last-write-wins.
   */
  baseUpdatedAt?: number
}

export type UpdateAnnotationResponse = {
  /** The stored row: the patch's result, or the row that outranked it. */
  annotation: ReaderAnnotation
  /**
   * false when an older capture time or a stale base was refused; the stored
   * row stands and writes nothing.
   */
  applied: boolean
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
