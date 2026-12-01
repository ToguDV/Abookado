/**
 * What the app keeps on the device so it can work with the network off.
 *
 * Three kinds of state, three homes, because they age differently (ADR-0031):
 *
 * - **Book bytes** live in IndexedDB, one record per book, only when the owner
 *   asked for them. A 89 MB PDF in `localStorage` is impossible and in the
 *   service worker's cache it could not be evicted one book at a time.
 * - **Snapshots** (catalogue, session, last position) live in `localStorage`:
 *   small JSON, read synchronously on boot. The catalogue one is merged, not
 *   replaced, because the page on screen is one query of many this device may
 *   have seen (ADR-0039); the others are written whole. The **annotated set**
 *   of a saved book is a snapshot too, but it lives beside the bytes in
 *   IndexedDB: an excerpt and a note are capped at 4000 characters each, so a
 *   well-annotated book is kilobytes of rows that must not compete with the
 *   catalogue copy for `localStorage`'s few megabytes (ADR-0043).
 * - **Writes made offline** queue in `localStorage` and go out, oldest capture
 *   first, when the API answers again. The server already refuses a capture
 *   older than the stored one (ADR-0023), so a flush cannot move a position
 *   backwards. A position is one row per book; an annotation is an object with
 *   an id the client minted, so its queue is a list of creates and a replay
 *   lands on the row it already made (ADR-0037). A removal queues too, as a
 *   tombstone carrying when it was captured, because the other device may hold
 *   a create for that id that has not been sent yet (ADR-0040).
 *
 * This file has no React in it: the provider is `app/lib/offline.tsx`.
 */
import type { BookDetail, BookSummary, Genre } from '../../shared/books.ts'
import type { ReaderAnnotation, ReadingProgress, SaveProgressRequest } from '../../shared/reader.ts'
import type { SessionUser } from '../../shared/auth.ts'
import {
  ApiError,
  createAnnotation as postAnnotation,
  deleteAnnotation as removeAnnotation,
  downloadBookFile,
  saveProgress,
} from './api.ts'

/* ------------------------------------------------------------- indexedb -- */

const DB_NAME = 'library-offline'
const DB_VERSION = 2
const BYTES = 'bytes'
const META = 'meta'
const ANNOTATIONS = 'annotations'

/** One saved book: the detail it had when it was saved, plus the bytes' shape. */
export type OfflineBook = {
  book: BookDetail
  /** The file name the server sent, kept for `File` identity inside the engine. */
  name: string
  mime: string
  /** Unix epoch milliseconds */
  savedAt: number
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser cannot keep a book on the device.'))
      return
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(BYTES)) database.createObjectStore(BYTES)
      if (!database.objectStoreNames.contains(META)) database.createObjectStore(META, { keyPath: 'id' })
      /* v2: created on an existing device without touching the bytes beside it */
      if (!database.objectStoreNames.contains(ANNOTATIONS)) {
        database.createObjectStore(ANNOTATIONS, { keyPath: 'bookId' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('The offline store could not open.'))
    request.onblocked = () => reject(new Error('Another tab is holding the offline store.'))
  })
}

function ask<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('The offline store failed.'))
  })
}

type MetaRow = OfflineBook & { id: number }

/** Every book saved on this device, newest first. Never reads the bytes. */
export async function listOfflineBooks(): Promise<OfflineBook[]> {
  const database = await openDatabase()
  try {
    const rows = await ask<MetaRow[]>(database.transaction(META, 'readonly').objectStore(META).getAll())
    return rows
      .sort((left, right) => right.savedAt - left.savedAt)
      .map(({ book, name, mime, savedAt }) => ({ book, name, mime, savedAt }))
  } finally {
    database.close()
  }
}

/** The saved bytes as the engine wants them: a `File` with the server's name. */
export async function readOfflineFile(id: number): Promise<File | null> {
  const database = await openDatabase()
  try {
    const transaction = database.transaction([META, BYTES], 'readonly')
    const meta = await ask<MetaRow | undefined>(transaction.objectStore(META).get(id))
    if (!meta) return null
    const bytes = await ask<Blob | undefined>(transaction.objectStore(BYTES).get(id))
    if (!bytes) return null
    return new File([bytes], meta.name, { type: meta.mime })
  } finally {
    database.close()
  }
}

/** The detail as it was saved, so the reader can draw its chrome with no network. */
export async function readOfflineDetail(id: number): Promise<BookDetail | null> {
  const database = await openDatabase()
  try {
    const meta = await ask<MetaRow | undefined>(database.transaction(META, 'readonly').objectStore(META).get(id))
    return meta?.book ?? null
  } finally {
    database.close()
  }
}

export async function writeOfflineBook(book: OfflineBook, bytes: Blob): Promise<void> {
  const database = await openDatabase()
  try {
    const transaction = database.transaction([META, BYTES], 'readwrite')
    transaction.objectStore(META).put({ ...book, id: book.book.id } satisfies MetaRow)
    transaction.objectStore(BYTES).put(bytes, book.book.id)
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error ?? new Error('The book could not be saved.'))
      transaction.onabort = () => reject(transaction.error ?? new Error('The book could not be saved.'))
    })
  } finally {
    database.close()
  }
}

export async function deleteOfflineBook(id: number): Promise<void> {
  const database = await openDatabase()
  try {
    const transaction = database.transaction([META, BYTES, ANNOTATIONS], 'readwrite')
    transaction.objectStore(META).delete(id)
    transaction.objectStore(BYTES).delete(id)
    /* the annotated set is the book's, not the library's: it leaves with the
     * bytes that were the only way to read it offline (ADR-0043) */
    transaction.objectStore(ANNOTATIONS).delete(id)
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error ?? new Error('The book could not be removed.'))
      transaction.onabort = () => reject(transaction.error ?? new Error('The book could not be removed.'))
    })
  } finally {
    database.close()
  }
}

/* ------------------------------------------------------------ snapshots -- */

const CATALOGUE_KEY = 'library-catalogue'
const SESSION_KEY = 'library-session'
const POSITION_KEY = 'library-positions'

function readJson<T>(key: string): T | null {
  try {
    const stored = window.localStorage.getItem(key)
    return stored ? (JSON.parse(stored) as T) : null
  } catch {
    return null
  }
}

/**
 * True when the value reached the store. A full or blocked store is not a
 * reason to break the screen, but a caller that promised the user "saved on
 * this device" needs to know the promise failed.
 */
function writeJson(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

function drop(key: string): void {
  try {
    window.localStorage.removeItem(key)
  } catch {
    /* nothing to do */
  }
}

/**
 * A catalogue book as a snapshot holds it. A shell that predates genres wrote
 * none, so the field is optional here: the absence is a fact about the copy on
 * this device, and nothing may turn it into "the owner picked none" (ADR-0038).
 */
export type SnapshotBook = Omit<BookSummary, 'genres' | 'coverVersion' | 'coverCustom'> & {
  genres?: Genre[]
  /** a copy saved before covers were editable knows neither of the two */
  coverVersion?: number
  coverCustom?: boolean
}

export type CatalogueSnapshot = { savedAt: number; books: SnapshotBook[] }

/**
 * How many books the copy on this device keeps. The snapshot is small JSON in
 * `localStorage`, which is a few megabytes shared with the queues, so it is
 * bounded rather than allowed to grow with a library the owner may page
 * through: past this, the newest ones this device has seen stay.
 */
const SNAPSHOT_LIMIT = 1000

/** One entry per id, newest first — the order `GET /api/books` answers in. */
function union(base: SnapshotBook[], incoming: SnapshotBook[]): SnapshotBook[] {
  const byId = new Map<number, SnapshotBook>()
  for (const book of base) byId.set(book.id, book)
  /* the answer is fresher than the copy on disk: it was read after it */
  for (const book of incoming) byId.set(book.id, book)

  return [...byId.values()]
    .sort((left, right) => right.addedAt - left.addedAt || right.id - left.id)
    .slice(0, SNAPSHOT_LIMIT)
}

function storeSnapshot(books: SnapshotBook[]): void {
  writeJson(CATALOGUE_KEY, { savedAt: Date.now(), books } satisfies CatalogueSnapshot)
}

export function recallCatalogue(): CatalogueSnapshot | null {
  const snapshot = readJson<CatalogueSnapshot>(CATALOGUE_KEY)

  /* read as written: a snapshot without `genres` says the set is unknown, not empty */
  return snapshot && Array.isArray(snapshot.books) ? snapshot : null
}

/**
 * Add what a request just answered with to the copy on this device. The
 * snapshot is every page this device has seen, so a search or a chip widens it
 * instead of replacing it with its own hits — the page on screen is one query,
 * and a filtered one must never cost the owner the shelf (ADR-0039).
 */
export function mergeCatalogue(books: SnapshotBook[]): void {
  const snapshot = recallCatalogue()
  storeSnapshot(union(snapshot?.books ?? [], books))
}

/** One book written where it sits, so an edit never truncates the copy. */
export function updateCatalogueBook(book: SnapshotBook): void {
  mergeCatalogue([book])
}

/** The server no longer has this book, so the copy on this device drops it. */
export function forgetCatalogueBook(id: number): void {
  const snapshot = recallCatalogue()
  if (!snapshot) return

  storeSnapshot(snapshot.books.filter((book) => book.id !== id))
}

export function forgetCatalogue(): void {
  drop(CATALOGUE_KEY)
}

/**
 * The cookie is the session; this is only the *name* on screen. It is what lets
 * a cold offline boot render the library instead of the sign-in form; the
 * server still refuses every call, and the first `401` clears it.
 */
export function rememberSession(user: SessionUser): void {
  writeJson(SESSION_KEY, user)
}

export function recallSession(): SessionUser | null {
  const user = readJson<SessionUser>(SESSION_KEY)
  return user && typeof user.username === 'string' ? user : null
}

export function forgetSession(): void {
  drop(SESSION_KEY)
}

/* ------------------------------------------------------------- position -- */

type Positions = Record<string, ReadingProgress>

/** The last position seen for a book, so an offline open resumes where it stopped. */
export function rememberPosition(bookId: number, progress: ReadingProgress): void {
  const positions = readJson<Positions>(POSITION_KEY) ?? {}
  positions[bookId] = progress
  writeJson(POSITION_KEY, positions)
}

export function recallPosition(bookId: number): ReadingProgress | null {
  return (readJson<Positions>(POSITION_KEY) ?? {})[bookId] ?? null
}

/* ---------------------------------------------- annotated set (copy) -- */

/**
 * The annotation list as this device last read it. An offline open has no
 * server to ask, and a list of only the creates still waiting showed the reader
 * a drawer missing everything they had already highlighted on this very device
 * (ADR-0043).
 */
type AnnotationSnapshot = {
  bookId: number
  /** When the list was last read from the library, in ms. */
  savedAt: number
  annotations: ReaderAnnotation[]
}

/**
 * Read, change, write one book's copy. A copy belongs to a saved book and
 * nothing else keeps it: a book that is not on this device cannot be opened
 * offline, so it has no reader to show a list to.
 *
 * Every failure is silence. This is a cache of a list the library owns, so a
 * full disk or a private window must cost an offline open some rows, never the
 * reader itself.
 */
async function updateSnapshot(
  bookId: number,
  change: (snapshot: AnnotationSnapshot) => AnnotationSnapshot | undefined,
): Promise<void> {
  let database: IDBDatabase
  try {
    database = await openDatabase()
  } catch {
    return
  }

  try {
    const transaction = database.transaction([META, ANNOTATIONS], 'readwrite')
    const meta = await ask<MetaRow | undefined>(transaction.objectStore(META).get(bookId))
    if (!meta) return

    const stored = await ask<AnnotationSnapshot | undefined>(
      transaction.objectStore(ANNOTATIONS).get(bookId),
    )
    const next = change(stored ?? { bookId, savedAt: 0, annotations: [] })
    if (next) transaction.objectStore(ANNOTATIONS).put(next)

    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error ?? new Error('The copy failed.'))
      transaction.onabort = () => reject(transaction.error ?? new Error('The copy failed.'))
    })
  } catch {
    /* the copy is not the library: losing a write to it costs rows offline */
  } finally {
    database.close()
  }
}

/**
 * Replace the copy with the list the library just answered with. The server's
 * list is the truth for that book, so it is written whole rather than merged —
 * what this device queued is not part of it and is merged at read time.
 */
export async function rememberAnnotations(
  bookId: number,
  annotations: ReaderAnnotation[],
): Promise<void> {
  await updateSnapshot(bookId, () => ({ bookId, savedAt: Date.now(), annotations }))
}

/**
 * One row the library has stored, or changed, written into the copy where it
 * sits. The copy is never created here: a first row would be a list of one that
 * hides every annotation this book already had.
 */
export async function rememberSnapshotAnnotation(
  bookId: number,
  annotation: ReaderAnnotation,
): Promise<void> {
  await updateSnapshot(bookId, (snapshot) => ({
    ...snapshot,
    annotations: [
      ...snapshot.annotations.filter((item) => item.id !== annotation.id),
      annotation,
    ],
  }))
}

/**
 * One row the library no longer has — removed here, removed on another device,
 * or refused for good — taken out of the copy, so the next offline open does
 * not bring back what this device already knows is gone.
 */
export async function forgetSnapshotAnnotation(bookId: number, id: string): Promise<void> {
  await updateSnapshot(bookId, (snapshot) => {
    const annotations = snapshot.annotations.filter((item) => item.id !== id)
    if (annotations.length === snapshot.annotations.length) return undefined
    return { ...snapshot, annotations }
  })
}

/** The copy read at open time, or `null` when this device never read the list. */
export async function recallAnnotations(bookId: number): Promise<ReaderAnnotation[] | null> {
  let database: IDBDatabase
  try {
    database = await openDatabase()
  } catch {
    return null
  }

  try {
    const snapshot = await ask<AnnotationSnapshot | undefined>(
      database.transaction(ANNOTATIONS, 'readonly').objectStore(ANNOTATIONS).get(bookId),
    )
    return snapshot?.annotations ?? null
  } catch {
    return null
  } finally {
    database.close()
  }
}

/* ------------------------------------------------- annotation queue -- */

/** Exported so the provider can watch the same key change in another tab. */
export const ANNOTATION_QUEUE_KEY = 'library-pending-annotations'

function readAnnotationQueue(): ReaderAnnotation[] {
  const queue = readJson<ReaderAnnotation[]>(ANNOTATION_QUEUE_KEY)
  return Array.isArray(queue) ? queue : []
}

function writeAnnotationQueue(queue: ReaderAnnotation[]): boolean {
  if (queue.length === 0) {
    drop(ANNOTATION_QUEUE_KEY)
    return true
  }
  return writeJson(ANNOTATION_QUEUE_KEY, queue)
}

/**
 * A create the API would not take, kept until it will. Unlike a position this
 * is not one row per book: a highlight is an object with an id, and the id is
 * the one the client minted, so a replay lands on the same row (ADR-0037).
 *
 * False means the device had no room to keep it: the caller must not tell the
 * reader it was saved.
 */
export function queueOfflineAnnotation(annotation: ReaderAnnotation): boolean {
  const queue = readAnnotationQueue().filter((item) => item.id !== annotation.id)
  return writeAnnotationQueue([...queue, annotation])
}

export function forgetQueuedAnnotation(id: string): void {
  writeAnnotationQueue(readAnnotationQueue().filter((item) => item.id !== id))
}

/** The creates waiting for the API, oldest first: one book's, or every book's. */
export function pendingAnnotations(bookId?: number): ReaderAnnotation[] {
  const queue = readAnnotationQueue()
  return bookId === undefined ? queue : queue.filter((item) => item.bookId === bookId)
}

/** The ids alone, which is all the drawer needs to mark a card as not synced. */
export function queuedAnnotationIds(): Set<string> {
  return new Set(readAnnotationQueue().map((item) => item.id))
}

/**
 * The list the drawer shows, from the three places a row can come from: what
 * the library answered with (or the copy this device keeps when it cannot
 * answer), the creates still waiting to be sent, and the removals this device
 * has already decided (ADR-0037, ADR-0040, ADR-0043).
 *
 * Newest first, whatever the two clocks say: the paint order and `newestAtCfi`
 * both read the first match as the newest.
 */
export function mergeAnnotationList(
  stored: ReaderAnnotation[],
  queued: ReaderAnnotation[],
  removing: Set<string>,
): ReaderAnnotation[] {
  const storedIds = new Set(stored.map((annotation) => annotation.id))
  const waiting = queued.filter(
    (annotation) => !storedIds.has(annotation.id) && !removing.has(annotation.id),
  )
  const visible = stored.filter((annotation) => !removing.has(annotation.id))

  return [...waiting, ...visible].sort((left, right) => right.createdAt - left.createdAt)
}

/* ------------------------------------------- annotation delete queue -- */

/** Exported so the provider can watch the same key change in another tab. */
export const ANNOTATION_DELETE_QUEUE_KEY = 'library-pending-annotation-deletes'

/**
 * One removal made on this device that the library has not acknowledged. The
 * stamp is what makes it a mergeable write rather than a missing row: the
 * tombstone it becomes is ordered against a create for the same id, so an older
 * replay cannot bring the annotation back (ADR-0040).
 */
export type QueuedDeletion = {
  bookId: number
  id: string
  /** When the client captured the delete, in ms. */
  deletedAt: number
}

function readDeleteQueue(): QueuedDeletion[] {
  const queue = readJson<QueuedDeletion[]>(ANNOTATION_DELETE_QUEUE_KEY)
  return Array.isArray(queue) ? queue : []
}

function writeDeleteQueue(queue: QueuedDeletion[]): boolean {
  if (queue.length === 0) {
    drop(ANNOTATION_DELETE_QUEUE_KEY)
    return true
  }
  return writeJson(ANNOTATION_DELETE_QUEUE_KEY, queue)
}

/** False means the device had no room to keep it: the caller must say so. */
export function queueOfflineAnnotationDelete(deletion: QueuedDeletion): boolean {
  const queue = readDeleteQueue().filter((item) => item.id !== deletion.id)
  return writeDeleteQueue([...queue, deletion])
}

export function forgetQueuedAnnotationDelete(id: string): void {
  writeDeleteQueue(readDeleteQueue().filter((item) => item.id !== id))
}

/** The removals waiting for the API, oldest first: one book's, or every book's. */
export function pendingAnnotationDeletes(bookId?: number): QueuedDeletion[] {
  const queue = readDeleteQueue()
  return bookId === undefined ? queue : queue.filter((item) => item.bookId === bookId)
}

/**
 * The ids alone. The reader subtracts them from the server's list, so a reopen
 * before the flush does not show a row this device already removed.
 */
export function pendingAnnotationDeleteIds(bookId?: number): Set<string> {
  return new Set(pendingAnnotationDeletes(bookId).map((item) => item.id))
}

export type AnnotationFlush = {
  sent: number
  /** Removals the library recorded. */
  deleted: number
  unauthorized: boolean
  /** Creates the library refused for good, so the caller can say so. */
  dropped: ReaderAnnotation[]
  /**
   * Removals the library refused for good. The intent is gone and the row is
   * still there, so the caller has to say that too: dropping it silently shows
   * a removal the next open of the book reverses.
   */
  refused: QueuedDeletion[]
  /**
   * Creates a tombstone refused: the annotation was removed on another device.
   * News, not a refusal — but the row is not in the library, so whoever painted
   * it has to take it back.
   */
  superseded: ReaderAnnotation[]
}

/**
 * Send the queued creates, then the queued removals. A highlight is not a
 * position: a write the server cannot take *yet* — no network, a 5xx — keeps
 * its place in the queue, because losing it is worse than a queue that outlives
 * a restart. Only a 4xx that a retry would fail the same way drops an entry (and
 * a create or a removal dropped that way is reported, not silently forgotten),
 * and a `401` stops the flush so the next sign-in retries it. A failure nobody
 * classified — a body that stopped mid-parse — is treated as retryable: the
 * queue is the only copy.
 *
 * Deletes go last on purpose: a create and a delete of one id both queued on
 * this device end absent, in that order, and the tombstone's capture time is
 * what the server orders them by anyway (ADR-0040).
 *
 * Every write the library accepted is mirrored into the copy this device keeps
 * for its next offline open: otherwise a highlight made offline and synced here
 * would be missing from it, and a removal would come back (ADR-0043).
 */
export async function flushOfflineAnnotations(): Promise<AnnotationFlush> {
  let sent = 0
  let deleted = 0
  const superseded: ReaderAnnotation[] = []
  const dropped: ReaderAnnotation[] = []
  const refused: QueuedDeletion[] = []

  for (const annotation of readAnnotationQueue()) {
    let verdict: 'sent' | 'keep' | 'drop' = 'sent'

    try {
      const created = await postAnnotation(annotation.bookId, {
        id: annotation.id,
        kind: annotation.kind,
        cfi: annotation.cfi,
        excerpt: annotation.excerpt ?? undefined,
        note: annotation.note ?? undefined,
        color: annotation.color,
        /* the day it was made, not the day it synced */
        createdAt: annotation.createdAt,
      })
      sent += 1
      await rememberSnapshotAnnotation(annotation.bookId, created)
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        return { sent, deleted, unauthorized: true, dropped, refused, superseded }
      }
      if (failure instanceof ApiError && failure.status === 409) {
        /* a tombstone newer than this create: the annotation was removed on
         * another device while this one was offline. The queue entry is spent,
         * and the caller says so without calling it a refusal. */
        superseded.push(annotation)
        forgetQueuedAnnotation(annotation.id)
        await forgetSnapshotAnnotation(annotation.bookId, annotation.id)
        continue
      }
      if (!(failure instanceof ApiError)) verdict = 'keep'
      else if (failure.status === 0 || failure.status >= 500) verdict = 'keep'
      else verdict = 'drop'
    }

    if (verdict === 'keep') {
      return { sent, deleted, unauthorized: false, dropped, refused, superseded }
    }
    if (verdict === 'drop') dropped.push(annotation)
    forgetQueuedAnnotation(annotation.id)
  }

  for (const deletion of readDeleteQueue()) {
    /* whether the library now holds the removal: it recorded it, or it never
     * had the row and the intent holds either way */
    let gone = false

    try {
      await removeAnnotation(deletion.bookId, deletion.id, { deletedAt: deletion.deletedAt })
      deleted += 1
      gone = true
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        return { sent, deleted, unauthorized: true, dropped, refused, superseded }
      }
      /* a failure nobody classified — a body that stopped mid-parse — or a
       * server that is not answering: the removal keeps its place */
      const retryable =
        !(failure instanceof ApiError) || failure.status === 0 || failure.status >= 500
      if (retryable) {
        return { sent, deleted, unauthorized: false, dropped, refused, superseded }
      }
      /* `404` is the ordinary answer for a create that never landed, and a row
       * that is already gone needs nothing: the intent holds either way. Any
       * other 4xx is the library refusing the removal, and the queue was its
       * only copy, so it is reported rather than silently forgotten. */
      if (failure instanceof ApiError && failure.status !== 404) refused.push(deletion)
      else gone = true
    }

    if (gone) await forgetSnapshotAnnotation(deletion.bookId, deletion.id)
    forgetQueuedAnnotationDelete(deletion.id)
  }

  return { sent, deleted, unauthorized: false, dropped, refused, superseded }
}

/* ---------------------------------------------------------- write queue -- */

const QUEUE_KEY = 'library-pending-progress'

type QueuedWrite = SaveProgressRequest

function readQueue(): Record<string, QueuedWrite> {
  const queue = readJson<Record<string, QueuedWrite>>(QUEUE_KEY)
  return queue && typeof queue === 'object' ? queue : {}
}

function writeQueue(queue: Record<string, QueuedWrite>): void {
  if (Object.keys(queue).length === 0) drop(QUEUE_KEY)
  else writeJson(QUEUE_KEY, queue)
}

/**
 * One write per book, newest capture wins: the queue is not a log. A position
 * captured before the one already queued is dropped here rather than sent and
 * refused later.
 */
export function queueOfflineProgress(bookId: number, progress: SaveProgressRequest): void {
  const queue = readQueue()
  const queued = queue[bookId]
  if (queued && (queued.updatedAt ?? 0) >= (progress.updatedAt ?? 0)) return
  queue[bookId] = progress
  writeQueue(queue)
}

export function pendingOfflineProgress(): number {
  return Object.keys(readQueue()).length
}

/**
 * Send everything the queue holds. A write that still fails stays queued; a
 * `401` stops the flush (the session is gone, and the next sign-in retries); a
 * refused write (`applied: false`) or a 4xx is gone for good, so it is dropped.
 */
export async function flushOfflineProgress(): Promise<{ sent: number; unauthorized: boolean }> {
  const queue = readQueue()
  let sent = 0

  for (const [bookId, progress] of Object.entries(queue)) {
    const id = Number(bookId)

    try {
      /* The stored row is the library's answer whether or not the capture won;
       * a refused write still has to reach the snapshot, or this device keeps
       * the position it lost and reopens there (ADR-0040). */
      const { progress: stored } = await saveProgress(id, progress)
      rememberPosition(id, stored)
      sent += 1
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        return { sent, unauthorized: true }
      }
      if (failure instanceof ApiError && failure.status === 0) {
        /* still offline or the server is down: keep the whole queue */
        return { sent, unauthorized: false }
      }
    }

    const current = readQueue()
    delete current[bookId]
    writeQueue(current)
  }

  return { sent, unauthorized: false }
}

/* ------------------------------------------------------------ the file -- */

/** Why a book could not be opened without a network. */
export class OfflineBookError extends Error {
  readonly reason: 'offline' | 'not_saved'

  constructor(reason: 'offline' | 'not_saved') {
    super('offline_book_unavailable')
    this.name = 'OfflineBookError'
    this.reason = reason
  }
}

export type BookFile = { file: File; source: 'network' | 'cache' }

/**
 * The bytes for one book: the network when there is one, the saved copy when
 * there is not. Books are content-addressed and never rewritten, so a saved
 * copy cannot be stale — only absent.
 */
export async function openBookFile(
  id: number,
  handlers: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<BookFile> {
  if (!navigator.onLine) {
    const saved = await readOfflineFile(id)
    if (saved) return { file: saved, source: 'cache' }
    throw new OfflineBookError('offline')
  }

  try {
    const file = await downloadBookFile(id, handlers)
    return { file, source: 'network' }
  } catch (failure) {
    if (handlers.signal?.aborted) throw failure
    const saved = await readOfflineFile(id)
    if (saved) return { file: saved, source: 'cache' }
    throw failure
  }
}

/* -------------------------------------------------------------- worker -- */

/** Same strings the worker listens for (`public/sw.js`). */
const WARM_MESSAGE = 'library-warm-shell'
const WARM_PDF_MESSAGE = 'library-warm-pdf'

/**
 * Tell the worker which URLs this page already fetched. The assets of the visit
 * that *installed* the worker were fetched before it controlled the page, so
 * without this the first offline boot would have the document and no scripts.
 * Only same-origin, non-API resources: those are the ones the shell needs.
 */
function warmShell(): void {
  const controller = navigator.serviceWorker?.controller
  if (!controller) return

  const urls = performance
    .getEntriesByType('resource')
    .map((entry) => entry.name)
    .filter((name) => name.startsWith(window.location.origin))
    .filter((name) => !new URL(name).pathname.startsWith('/api/'))

  if (urls.length > 0) controller.postMessage({ type: WARM_MESSAGE, urls })
}

/**
 * Ask the worker for the pdf.js renderer and its standard fonts, so the first
 * offline open of a saved PDF is not the first open. Called when a PDF is
 * saved and never at install: a reader who never opens one pays nothing, and
 * the install does not wait on 3.7 MB (ADR-0036).
 *
 * `ready` waits for the install a first visit started; posting to the active
 * worker does not require it to control this page yet.
 */
export function warmPdfEngine(): void {
  if (!('serviceWorker' in navigator)) return

  void navigator.serviceWorker.ready
    .then((registration) => registration.active?.postMessage({ type: WARM_PDF_MESSAGE }))
    .catch(() => {
      /* no worker means no offline mode, which the drawer already reports */
    })
}

/**
 * Registered in a production build, and in the smoke suite
 * (`VITE_ENABLE_SW=1`) because that is where the offline path is verified.
 * Never in `npm run dev`: a cache-first worker over Vite's module graph would
 * serve yesterday's source.
 */
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return
  if (!(import.meta.env.PROD || import.meta.env.VITE_ENABLE_SW === '1')) return

  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register('/sw.js')
      .then(() => {
        /* a first visit is claimed mid-session: hand over what it loaded */
        navigator.serviceWorker.addEventListener('controllerchange', warmShell)
        warmShell()
      })
      .catch(() => {
        /* an unregistered worker only means no offline shell: the app still runs */
      })
  })
}
