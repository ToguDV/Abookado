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
 *   queued, minus the deletes still queued, newest first;
 * - the queue row is the owner's newest word: a create patched while its
 *   request was in flight sends the difference as a patch, and an answer only
 *   settles the row if the copy that was queued is the copy that was sent.
 *   Once the library holds the row, the entry is marked `live` and every
 *   later replay is a PATCH: a POST of a live id answers with the stored copy
 *   and changes nothing, so falling back to one would silently drop the newer
 *   text (ADR-0073);
 * - a refusal is kept, not erased: the row stays on this phone marked unsent
 *   and the flush result says how many, because the library refusing a write
 *   is news the owner has to hear (ADR-0037, ADR-0040, ADR-0073).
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
  /**
   * The library already holds this row, so the entry replays as a PATCH. A
   * POST of a live id answers with the stored copy and updates nothing
   * (`server/reader/repository.ts`), which is why the fallback after a create
   * must never be another create.
   */
  live: boolean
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
 * so an offline shelf cannot grow without limit. A book whose bytes this
 * phone keeps is not counted against it — the copy exists so a saved book
 * opens offline (ADR-0039, ADR-0079).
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

/** One catalogue row, as the prune rule reads it. */
export type CatalogueRow = { id: number; addedAt: number }

export type CataloguePruneInput = {
  /** Every catalogue row on this phone. */
  rows: ReadonlyArray<CatalogueRow>
  /** Book ids whose bytes this phone is keeping. */
  savedIds: ReadonlySet<number>
  limit?: number
  /**
   * The ids a walk of the **whole** library answered. Only a walk that reached
   * its last page is authoritative; a search or a chip answers a subset and
   * passes nothing here.
   */
  walkIds?: ReadonlySet<number>
}

/**
 * The catalogue rows to delete. A book saved on this phone is never one of
 * them: ADR-0039 writes it into the copy so the Offline shelf can find it,
 * and a prune that ignored that promise left the bytes on the phone with no
 * row to open them from. Past `CATALOGUE_LIMIT` only the newest survive, and
 * a complete walk is authoritative — a row it did not name is a book the
 * library no longer has (ADR-0079).
 */
export function cataloguePruneIds(input: CataloguePruneInput): number[] {
  const limit = input.limit ?? CATALOGUE_LIMIT
  const newest = [...input.rows]
    .sort((left, right) => right.addedAt - left.addedAt || right.id - left.id)
    .slice(0, limit)
  const kept = new Set(newest.map((row) => row.id))
  const doomed = new Set<number>()

  for (const row of input.rows) {
    if (input.savedIds.has(row.id)) continue
    if (!kept.has(row.id)) {
      doomed.add(row.id)
      continue
    }
    /* a complete walk saw every id the library still has: one it did not name
     * is gone, wherever it sits in the newest-1000 order */
    if (input.walkIds !== undefined && !input.walkIds.has(row.id)) {
      doomed.add(row.id)
    }
  }

  return [...doomed].sort((left, right) => left - right)
}

/**
 * How many ids one `DELETE … WHERE book_id IN (…)` binds. SQLite's ceiling on
 * the number of bound variables is a build property, not a constant: 999 before
 * 3.32, which is what Android 12 and below ship, and `minSdk` here is 24. A
 * 1000-row prune bound one parameter per id and failed there — inside the
 * transaction that was also storing the page, so the walk silently remembered
 * nothing at all. The delete therefore goes in bounded batches (ADR-0079).
 */
export const PRUNE_DELETE_BATCH = 500

/**
 * The delete split into batches no statement is allowed to exceed. Every id
 * lands in exactly one batch, and no batch is empty, so a statement is never
 * built with a dangling `IN ()`.
 */
export function catalogueDeleteBatches(ids: ReadonlyArray<number>): number[][] {
  const batches: number[][] = []
  for (let start = 0; start < ids.length; start += PRUNE_DELETE_BATCH) {
    batches.push(ids.slice(start, start + PRUNE_DELETE_BATCH))
  }
  return batches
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

/**
 * A patch applied to a row whose create is still queued.
 *
 * `updatedAt` is the time this owner captured the edit, and it travels with the
 * entry: without it the copy the phone replays cannot be ordered against the row
 * on the library, and a device that edited later would lose (ADR-0078). The
 * caller passes it; an older call keeps the stamp the row already has.
 */
export function applyAnnotationPatch(
  annotation: ReaderAnnotation,
  patch: UpdateAnnotationRequest,
): ReaderAnnotation {
  return {
    ...annotation,
    /* `null` and an empty string both clear the note */
    ...(patch.note !== undefined ? { note: patch.note ? patch.note : null } : {}),
    ...(patch.color !== undefined ? { color: patch.color } : {}),
    updatedAt: patch.updatedAt ?? annotation.updatedAt,
  }
}

/**
 * What the owner changed in a queued create while its request was in flight.
 * A patch only ever touches the note and the colour (ADR-0037), so the fields
 * those two could have changed are the whole revision: `null` means the row
 * queued now is still the row that was sent, and its answer settles it.
 */
export function createPatchFromQueue(
  sent: QueuedCreate,
  queued: QueuedCreate | null,
): UpdateAnnotationRequest | null {
  if (queued === null) return null
  const patch: UpdateAnnotationRequest = {}
  if (queued.annotation.note !== sent.annotation.note) {
    /* an empty note is the cleared one: the wire reads both as a clear */
    patch.note = queued.annotation.note ?? ''
  }
  if (queued.annotation.color !== sent.annotation.color) {
    patch.color = queued.annotation.color
  }
  if (Object.keys(patch).length === 0) return null
  /* the capture of the copy being replayed: the server refuses a patch older
   * than the row's own capture rather than overwrite a newer device (ADR-0078) */
  patch.updatedAt = queued.annotation.updatedAt
  return patch
}

/**
 * The copy an answer leaves queued. `null` when the copy queued now is still
 * the copy that was sent, so the answer settles the entry; otherwise the
 * newer copy, which stays queued. The caller marks that entry `live`, because
 * the library holds the row and the next replay must be the patch it is: a
 * replayed create answers with the stored copy and changes nothing, so keeping
 * it as a create would delete the entry next pass and overwrite the row with
 * older words (ADR-0073).
 */
export function newerQueuedCreate(
  sent: QueuedCreate,
  queued: QueuedCreate | null,
): QueuedCreate | null {
  return createPatchFromQueue(sent, queued) === null ? null : queued
}

/**
 * The revision a `live` entry replays: the row exists on the library, so the
 * entry goes out as the patch it is — the whole note and colour it holds now,
 * not a difference against a snapshot nobody kept.
 */
export function queuedCreatePatch(entry: QueuedCreate): UpdateAnnotationRequest {
  return {
    note: entry.annotation.note ?? '',
    color: entry.annotation.color,
    updatedAt: entry.annotation.updatedAt,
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
  /** A queued create the library already holds replays through this. */
  updateAnnotation(
    bookId: number,
    annotationId: string,
    patch: UpdateAnnotationRequest,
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
  /**
   * Creates that answered and whose row the caller stored. A list read that
   * was already in flight when that happened cannot know them, so it must not
   * delete them (ADR-0073).
   */
  stored: QueuedCreate[]
}

export function emptyAnnotationFlushResult(): AnnotationFlushResult {
  return {
    sent: 0,
    deleted: 0,
    unauthorized: false,
    dropped: [],
    refused: [],
    superseded: [],
    stored: [],
  }
}

/**
 * What the library refused for good in one pass, split by what happens to it:
 * a refused create keeps its row and text on this phone, a refused removal is
 * spent (the row reappears on the next read) and a refused position is gone —
 * it is discarded, not kept. All three are the owner's news; the queue simply
 * shrinking under them is not.
 */
export type Refusals = {
  /** Creates refused: row and text stay, marked unsent. */
  kept: number
  /** Removals refused: the entry is spent and the row comes back on a read. */
  removals: number
  /** Positions refused: the capture is discarded and cannot be sent again. */
  positions: number
}

export function refusalsOf(
  progress: ProgressFlushResult,
  annotations: AnnotationFlushResult,
): Refusals {
  return {
    kept: annotations.dropped.length,
    removals: annotations.refused.length,
    positions: progress.dropped.length,
  }
}

/** How many queued writes the library refused for good in one pass. */
export function refusedCount(refusals: Refusals): number {
  return refusals.kept + refusals.removals + refusals.positions
}

/* ------------------------------------------------------------ the origin -- */

/**
 * What the address the phone stores means for the rows already in the store.
 *
 * - `claim` — the store has never recorded a server: a fresh install, or one
 *   from before the origin was written. The stored address becomes its
 *   origin, and whatever is queued may be replayed against it.
 * - `same` — the rows were written for this address, so the queue is its.
 * - `foreign` — they belong to another library, where a book id meant another
 *   book. They are never replayed here; the store is left behind instead
 *   (ADR-0079).
 * - `unknown` — there is no stored address to compare against yet.
 */
export type OriginVerdict = 'claim' | 'same' | 'foreign' | 'unknown'

export function originVerdict(
  stored: string | null,
  address: string | null,
): OriginVerdict {
  if (address === null) return 'unknown'
  if (stored === null) return 'claim'
  return stored === address ? 'same' : 'foreign'
}

/** What leaving a server did: the store is empty, or the change was refused. */
export type ResetOutcome = 'reset' | 'refused'

export type LeaveServerSteps = {
  /** How many queued writes the store holds right now. */
  pending(): Promise<number>
  /** The flush, answering what it left queued; `null` when it could not run. */
  flush(): Promise<{ pending: number } | null>
  /** Empties the store. Only ever called once nothing is waiting. */
  reset(): Promise<void>
}

export type LeaveServerOptions = {
  /**
   * The owner has confirmed that the queued writes are lost: they belong to a
   * library that is gone (a destroyed box, an address nothing can answer
   * again), so the flush can never drain them and the refusal would lock the
   * phone to a server that no longer exists. The destructive path only, taken
   * from a confirmation that names the count (ADR-0079).
   */
  discardPending?: boolean
}

/**
 * Leaving a server is not the moment to lose a write (ADR-0079). A queued
 * write belongs to the server being left, so it is flushed first, and the
 * store is emptied only when the pass left nothing behind. A change that
 * cannot send them is **refused**: the queue keeps the only copy until the
 * owner reconnects and tries again, and the screen says how many are waiting.
 *
 * The one way past the refusal is the owner's explicit `discardPending` — the
 * library is gone, so nothing else could ever send those rows, and a setting
 * that cannot be changed is worse than a write that cannot be sent.
 */
export async function leaveServer(
  steps: LeaveServerSteps,
  options: LeaveServerOptions = {},
): Promise<ResetOutcome> {
  if (options.discardPending !== true) {
    const queued = await steps.pending()
    if (queued > 0) {
      const result = await steps.flush()
      if (result === null) return 'refused'
      if ((await steps.pending()) > 0) return 'refused'
    }
  }
  await steps.reset()
  return 'reset'
}

/* -------------------------------------------------------- reconciliation -- */

/** What one reconciliation pass settled, and whether it finished at all. */
export type ReconcileOutcome = 'same' | 'claimed' | 'cleared' | 'failed'

export type ReconcileSteps = {
  /** The origin the store records, read fresh: the store is the truth. */
  readOrigin(): Promise<string | null>
  /** Empties the rows and the bytes of another library. */
  clear(): Promise<void>
  /** Records the address the store now belongs to. */
  putOrigin(origin: string): Promise<void>
  /** Re-reads the store into the screen once it has been settled. */
  reload(): Promise<void>
}

/**
 * Makes the store's recorded origin agree with the address the phone stores:
 * `same` when they already agree, `claimed` when an unclaimed store (a fresh
 * install, or a database from before this ADR) was claimed, `cleared` when the
 * rows belonged to another library and were emptied before the claim, and
 * `failed` when the store could not be read or written.
 *
 * **Only a pass that finished may be remembered as done.** The caller marks
 * the address reconciled on anything but `failed`, so a locked or busy store at
 * boot is retried by the next flush instead of silencing every queue for the
 * life of the process (ADR-0079). `same` writes nothing and reloads nothing:
 * there is nothing to claim.
 */
export async function reconcileStore(
  address: string,
  steps: ReconcileSteps,
): Promise<ReconcileOutcome> {
  try {
    const stored = await steps.readOrigin()
    const verdict = originVerdict(stored, address)
    if (verdict === 'same') return 'same'
    /* `address` is a string here, so the only verdicts left are claim and
     * foreign; anything else means the comparison itself did not happen */
    if (verdict === 'unknown') return 'failed'

    if (verdict === 'foreign') await steps.clear()
    await steps.putOrigin(address)
    await steps.reload()
    return verdict === 'foreign' ? 'cleared' : 'claimed'
  } catch {
    return 'failed'
  }
}

/* ----------------------------------------------------------- store epochs -- */

/**
 * Whether a pass that started under `started` is still talking to the store it
 * started against. Changing server empties the store and moves the counter, so
 * an answer that lands afterwards is dropped: the row it carries belongs to
 * the library being left, and writing it under a book id of the new one would
 * put a position that book never had in front of the reader (ADR-0065,
 * ADR-0073).
 */
export function isSameStoreGeneration(started: number, current: number): boolean {
  return started === current
}

/* ------------------------------------------------------- in-flight writes -- */

/**
 * A local write still running, tagged with the store generation it started
 * under. `reset` moves the generation and waits for exactly these, because a
 * row the write had already decided to store would otherwise land in the
 * store it empties (ADR-0073).
 */
export type TrackedWrite = {
  generation: number
  running: Promise<unknown>
}

/**
 * The tracked writes a reset has to outlive: those that started **before** the
 * generation moved. A write that begins after the bump carries the new
 * generation, so its row belongs to the store being filled rather than the
 * one being emptied, and draining it would hold the switch open for nothing.
 */
export function writesToDrain(
  writes: Iterable<TrackedWrite>,
  generation: number,
): Promise<unknown>[] {
  const waiting: Promise<unknown>[] = []
  for (const write of writes) {
    if (write.generation < generation) waiting.push(write.running)
  }
  return waiting
}

/**
 * What `reset` does before it empties the store: wait for every write that
 * started under the old generation and for the flush already in flight.
 * Settled either way — a write that failed has nothing left to land.
 */
export async function drainBeforeReset(
  writes: Iterable<TrackedWrite>,
  generation: number,
  flush: Promise<unknown> | null = null,
): Promise<void> {
  const waiting = writesToDrain(writes, generation)
  if (flush !== null) waiting.push(flush)
  if (waiting.length === 0) return
  await Promise.allSettled(waiting)
}

/** The store's end of a reset, as steps a plain test can hand fakes to. */
export type ResetSteps = {
  /** Moves the store's epoch and answers the new one. */
  bumpGeneration(): number
  /** The writes tracked at this moment. */
  writes(): Iterable<TrackedWrite>
  /** The flush already in flight, if any. */
  flush(): Promise<unknown> | null
  /** Empties every row. */
  clear(): Promise<void>
  /** Deletes the bytes the rows pointed at. */
  deleteFiles(): Promise<void>
}

/**
 * Reset, in the only order that is safe: move the epoch, wait for the writes
 * and the flush that belong to the store being left, and only then empty it.
 * Clearing first is the race this exists to make impossible (ADR-0073).
 */
export async function resetStore(steps: ResetSteps): Promise<void> {
  const generation = steps.bumpGeneration()
  await drainBeforeReset(steps.writes(), generation, steps.flush())
  await steps.clear()
  await steps.deleteFiles()
}

/**
 * Annotation ids a flush stored after a list read had already been requested,
 * per book. The read's answer was computed before those rows existed, so it
 * cannot be allowed to delete them from this phone; they are spent by the next
 * read, which starts after them (ADR-0073).
 */
export type SyncedIds = ReadonlyMap<number, ReadonlySet<string>>

const NO_IDS: ReadonlySet<string> = new Set<string>()

/** Adds the ids one pass stored for a book, keeping whatever is already held. */
export function rememberSyncedIds(
  synced: SyncedIds,
  bookId: number,
  ids: readonly string[],
): SyncedIds {
  if (ids.length === 0) return synced
  const next = new Map(synced)
  next.set(bookId, new Set([...(synced.get(bookId) ?? NO_IDS), ...ids]))
  return next
}

/** What one list read must keep, and the map with those ids spent. */
export function takeSyncedIds(
  synced: SyncedIds,
  bookId: number,
): { keep: ReadonlySet<string>; rest: SyncedIds } {
  const keep = synced.get(bookId) ?? NO_IDS
  if (keep.size === 0) return { keep: NO_IDS, rest: synced }
  const rest = new Map(synced)
  rest.delete(bookId)
  return { keep, rest }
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

  /* The sender's answer is what the verdicts below classify. A hook that
   * throws is this device failing to write its own rows — a store error, a
   * refused patch — never the library's verdict on the entry, so it leaves
   * that entry queued for the next pass instead of being read as `4xx` and
   * dropping the only copy (ADR-0073). */
  for (const entry of creates) {
    let stored: ReaderAnnotation
    try {
      /* A live entry is an edit the library has not heard yet: it goes out as
       * a patch, because a second create would answer with the stored copy. */
      stored = entry.live
        ? await sender.updateAnnotation(entry.bookId, entry.id, queuedCreatePatch(entry))
        : await sender.createAnnotation(
            entry.bookId,
            createRequestFromAnnotation(entry.annotation),
          )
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
      continue
    }
    result.sent += 1
    await hooks.onCreateSent?.(entry, stored)
    result.stored.push(entry)
  }

  for (const entry of deletes) {
    try {
      await sender.deleteAnnotation(entry.bookId, entry.id, entry.deletedAt)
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
      continue
    }
    result.deleted += 1
    await hooks.onDeleteAcknowledged?.(entry)
  }

  return result
}
