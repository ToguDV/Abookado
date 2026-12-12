/*
 * The offline write queues as pure decisions: no React Native, no SQLite,
 * no file system, so the rules can be tested in plain Node.
 *
 * `store.ts` owns the rows, `sync.ts` wires these flush functions to the
 * database, and this file answers only the questions the web implementation
 * answered in `app/lib/offlineStore.ts`:
 *
 * - a queued position is one entry per book and the newest capture wins;
 * - annotations flush creates first and deletes afterwards, so a create and
 *   a delete of one id both queued here end absent, in that order
 *   (ADR-0040);
 * - a `401` stops everything (the session owns the dead credential), a
 *   network failure or a `5xx` keeps its place and stops the flush, a `409`
 *   on a create means a newer tombstone superseded it, a `404` on a delete
 *   is success because the intent holds either way, and any other `4xx` is
 *   a refusal a retry would fail the same way, so that entry is dropped
 *   and reported;
 * - the list a reader sees is the stored rows, plus the creates still
 *   queued, minus the deletes still queued, newest first.
 *
 * A failure nobody classified — a body that stopped mid-parse, a thrown
 * non-API error — is treated as retryable: the queue is the only copy.
 */
import type { BookSummary } from '../../../shared/books.ts'
import type {
  CreateAnnotationRequest,
  ReaderAnnotation,
  ReadingProgress,
  SaveProgressRequest,
  UpdateAnnotationRequest,
} from '../../../shared/reader.ts'
import { ApiError } from '../api.ts'

/* -------------------------------------------------------------- entries -- */

/** A queued progress write: one per book, ordered by its capture time. */
export type QueuedProgress = {
  bookId: number
  progress: SaveProgressRequest
  capture: number
}

/** A queued annotation create. The capture is the day it was made. */
export type QueuedCreate = {
  id: string
  bookId: number
  annotation: ReaderAnnotation
  capture: number
}

/** A queued annotation removal, carrying when it was captured. */
export type QueuedDelete = {
  bookId: number
  id: string
  deletedAt: number
}

/** The capture time a progress write is ordered by. */
export function progressCapture(progress: SaveProgressRequest, now: number = Date.now()): number {
  return progress.updatedAt ?? now
}

/**
 * The capture a stored row was written with. Newer rows carry it on the wire
 * (`capturedAt`); a legacy row only has the server's clock, which is the best
 * ordering it can support.
 */
export function captureOfProgress(progress: ReadingProgress): number {
  return progress.capturedAt ?? progress.updatedAt
}

/**
 * Whether a stored library row is newer than what this phone holds. An equal
 * capture is the same write and keeps the local row.
 *
 * The caller settles the queue first: a queued write captured after the
 * library's row is this phone's newer truth and is not put to this test; one
 * the library has outlived is dropped instead of replayed.
 */
export function shouldAdoptServerProgress(
  local: ReadingProgress | null,
  server: ReadingProgress,
): boolean {
  if (local === null) return true
  return local.updatedAt < captureOfProgress(server)
}

/**
 * One entry per book, newest capture wins; an equal capture keeps the entry
 * already queued, exactly as the web queue dropped the later write.
 */
export function mergeQueuedProgress(
  existing: QueuedProgress | null,
  incoming: QueuedProgress,
): QueuedProgress {
  if (existing !== null && existing.capture >= incoming.capture) return existing
  return incoming
}

/* ------------------------------------------------------------- catalogue -- */

/**
 * How many books the catalogue copy on this device keeps: past this, the
 * newest ones this device has seen stay. The web snapshot was bounded by
 * `localStorage`; here the bound is a reading decision, not a storage one,
 * so an offline shelf cannot grow without limit.
 */
export const CATALOGUE_LIMIT = 1000

/** One entry per id, newest first — incoming rows are the fresher copy. */
export function mergeCatalogueBooks(
  existing: BookSummary[],
  incoming: BookSummary[],
  limit: number = CATALOGUE_LIMIT,
): BookSummary[] {
  const byId = new Map<number, BookSummary>()
  for (const book of existing) byId.set(book.id, book)
  for (const book of incoming) byId.set(book.id, book)
  return [...byId.values()]
    .sort((left, right) => right.addedAt - left.addedAt || right.id - left.id)
    .slice(0, limit)
}

/* ------------------------------------------------------------ annotations -- */

/** The local row an optimistic create shows before the server answers. */
export function optimisticAnnotation(
  bookId: number,
  draft: CreateAnnotationRequest,
  id: string,
  createdAt: number,
): ReaderAnnotation {
  return {
    id,
    bookId,
    kind: draft.kind,
    cfi: draft.cfi,
    ...(draft.dialect ? { dialect: draft.dialect } : {}),
    excerpt: draft.excerpt ?? null,
    note: draft.note ?? null,
    /* the server's own default when a create omits the colour */
    color: draft.color ?? 'moss',
    createdAt,
    updatedAt: createdAt,
  }
}

/** A patch applied to a row whose create is still queued. */
export function applyAnnotationPatch(
  annotation: ReaderAnnotation,
  patch: UpdateAnnotationRequest,
): ReaderAnnotation {
  return {
    ...annotation,
    /* `null` and an empty string both clear the note */
    ...(patch.note !== undefined ? { note: patch.note ? patch.note : null } : {}),
    ...(patch.color !== undefined ? { color: patch.color } : {}),
  }
}

/** The request a queued create is replayed with. */
export function createRequestFromAnnotation(
  annotation: ReaderAnnotation,
): CreateAnnotationRequest {
  return {
    id: annotation.id,
    kind: annotation.kind,
    cfi: annotation.cfi,
    ...(annotation.dialect ? { dialect: annotation.dialect } : {}),
    excerpt: annotation.excerpt ?? undefined,
    note: annotation.note ?? undefined,
    color: annotation.color,
    /* the day it was made, not the day it synced */
    createdAt: annotation.createdAt,
  }
}

/**
 * The list a reader sees, from the three places a row can come from: what
 * this phone stored, the creates still waiting to be sent, and the removals
 * this phone already decided. Stored rows win over a queued create of the
 * same id; a queued delete hides either. Newest first.
 */
export function mergeAnnotationList(
  stored: ReaderAnnotation[],
  queuedCreates: ReaderAnnotation[],
  removingIds: ReadonlySet<string>,
): ReaderAnnotation[] {
  const storedIds = new Set(stored.map((annotation) => annotation.id))
  const waiting = queuedCreates.filter(
    (annotation) => !storedIds.has(annotation.id) && !removingIds.has(annotation.id),
  )
  const visible = stored.filter((annotation) => !removingIds.has(annotation.id))
  return [...waiting, ...visible].sort((left, right) => right.createdAt - left.createdAt)
}

/* -------------------------------------------------------------- failures -- */

export type ProgressFailure = 'unauthorized' | 'stop' | 'drop'
export type CreateFailure = 'unauthorized' | 'stop' | 'drop' | 'superseded'
export type DeleteFailure = 'unauthorized' | 'stop' | 'drop' | 'gone'

function statusOf(error: unknown): number | null {
  return error instanceof ApiError ? error.status : null
}

/** No network, a `5xx`, or a failure nobody classified: keep the entry. */
export function isRetryableFailure(error: unknown): boolean {
  const status = statusOf(error)
  return status === null || status === 0 || status >= 500
}

export function classifyProgressFailure(error: unknown): ProgressFailure {
  if (statusOf(error) === 401) return 'unauthorized'
  if (isRetryableFailure(error)) return 'stop'
  return 'drop'
}

export function classifyCreateFailure(error: unknown): CreateFailure {
  const status = statusOf(error)
  if (status === 401) return 'unauthorized'
  /* a tombstone newer than this create already owns the id (ADR-0040) */
  if (status === 409) return 'superseded'
  if (isRetryableFailure(error)) return 'stop'
  return 'drop'
}

export function classifyDeleteFailure(error: unknown): DeleteFailure {
  const status = statusOf(error)
  if (status === 401) return 'unauthorized'
  /* the row is already gone, or never landed: the intent holds either way */
  if (status === 404) return 'gone'
  if (isRetryableFailure(error)) return 'stop'
  return 'drop'
}

/* ----------------------------------------------------------------- flush -- */

/** The server calls a flush needs, in the shape the queues speak. */
export type QueueSender = {
  saveProgress(
    bookId: number,
    progress: SaveProgressRequest,
  ): Promise<{ progress: ReadingProgress; applied: boolean }>
  createAnnotation(
    bookId: number,
    annotation: CreateAnnotationRequest,
  ): Promise<ReaderAnnotation>
  deleteAnnotation(bookId: number, annotationId: string, deletedAt: number): Promise<void>
}

export type ProgressFlushHooks = {
  /** The library answered, won or refused: `stored` is its row either way. */
  onSent?: (
    entry: QueuedProgress,
    stored: ReadingProgress,
    applied: boolean,
  ) => void | Promise<void>
  onDropped?: (entry: QueuedProgress) => void | Promise<void>
}

export type ProgressFlushResult = {
  sent: number
  dropped: QueuedProgress[]
  unauthorized: boolean
}

/**
 * Send every queued position in the order given. A `401` stops the flush
 * (the session is gone and the next sign-in retries); a retryable failure
 * keeps the entry and stops; any other refusal drops that entry and
 * continues. Success and a refused capture (`applied: false`) are both
 * `sent`: the stored row is the library's answer either way and the caller
 * writes it where it belongs.
 */
export async function flushProgressQueue(
  entries: QueuedProgress[],
  sender: QueueSender,
  hooks: ProgressFlushHooks = {},
): Promise<ProgressFlushResult> {
  let sent = 0
  const dropped: QueuedProgress[] = []

  for (const entry of entries) {
    try {
      const stored = await sender.saveProgress(entry.bookId, entry.progress)
      sent += 1
      await hooks.onSent?.(entry, stored.progress, stored.applied)
    } catch (failure) {
      const verdict = classifyProgressFailure(failure)
      if (verdict === 'unauthorized') return { sent, dropped, unauthorized: true }
      if (verdict === 'stop') return { sent, dropped, unauthorized: false }
      dropped.push(entry)
      await hooks.onDropped?.(entry)
    }
  }

  return { sent, dropped, unauthorized: false }
}

export type AnnotationFlushHooks = {
  onCreateSent?: (
    entry: QueuedCreate,
    stored: ReaderAnnotation,
  ) => void | Promise<void>
  /** A tombstone refused the create: news, so the caller takes the row back. */
  onCreateSuperseded?: (entry: QueuedCreate) => void | Promise<void>
  /** The library refused the create for good; the caller drops its row. */
  onCreateDropped?: (entry: QueuedCreate) => void | Promise<void>
  /** Recorded, or already gone: the removal holds either way. */
  onDeleteAcknowledged?: (entry: QueuedDelete) => void | Promise<void>
  /** Refused for good: the entry is dropped and reported, never silently. */
  onDeleteRefused?: (entry: QueuedDelete) => void | Promise<void>
}

export type AnnotationFlushResult = {
  sent: number
  /** Removals the library recorded, as opposed to ones already gone. */
  deleted: number
  unauthorized: boolean
  dropped: QueuedCreate[]
  refused: QueuedDelete[]
  superseded: QueuedCreate[]
}

export function emptyAnnotationFlushResult(): AnnotationFlushResult {
  return { sent: 0, deleted: 0, unauthorized: false, dropped: [], refused: [], superseded: [] }
}

/**
 * Send the queued creates, then the queued removals. Idempotent by
 * construction: a create carries the id the client minted, so a replay
 * lands on the row it already made, and a replayed delete is answered the
 * same way twice. See the failure rules at the top of this file.
 */
export async function flushAnnotationQueue(
  creates: QueuedCreate[],
  deletes: QueuedDelete[],
  sender: QueueSender,
  hooks: AnnotationFlushHooks = {},
): Promise<AnnotationFlushResult> {
  const result = emptyAnnotationFlushResult()

  for (const entry of creates) {
    try {
      const stored = await sender.createAnnotation(
        entry.bookId,
        createRequestFromAnnotation(entry.annotation),
      )
      result.sent += 1
      await hooks.onCreateSent?.(entry, stored)
    } catch (failure) {
      const verdict = classifyCreateFailure(failure)
      if (verdict === 'unauthorized') {
        result.unauthorized = true
        return result
      }
      if (verdict === 'stop') return result
      if (verdict === 'superseded') {
        result.superseded.push(entry)
        await hooks.onCreateSuperseded?.(entry)
      } else {
        result.dropped.push(entry)
        await hooks.onCreateDropped?.(entry)
      }
    }
  }

  for (const entry of deletes) {
    try {
      await sender.deleteAnnotation(entry.bookId, entry.id, entry.deletedAt)
      result.deleted += 1
      await hooks.onDeleteAcknowledged?.(entry)
    } catch (failure) {
      const verdict = classifyDeleteFailure(failure)
      if (verdict === 'unauthorized') {
        result.unauthorized = true
        return result
      }
      if (verdict === 'stop') return result
      if (verdict === 'gone') {
        await hooks.onDeleteAcknowledged?.(entry)
      } else {
        result.refused.push(entry)
        await hooks.onDeleteRefused?.(entry)
      }
    }
  }

  return result
}
