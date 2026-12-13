/*
 * What the phone keeps so it can work with the network off: rows in SQLite
 * (`library.db`, see `schema.ts`) and book bytes as files.
 *
 * - **Book bytes** are downloaded authenticated to
 *   `documentDirectory/books/<id>.<ext>` only when the owner asked to save
 *   the book. An open that was never saved lands in `cacheDirectory`, where
 *   the system may evict it and the app deletes it without ceremony — it was
 *   never promised to anyone.
 * - **Snapshots** (catalogue, position, annotations) are rows here, read
 *   back in one load so a cold offline boot draws the shelf, resumes the
 *   book and paints its drawer with no network.
 * - **Queued writes** are rows too (`sync.ts` replays them). Removing a
 *   saved book deletes its file and its `saved_book` row and nothing else:
 *   the position, the annotations and the catalogue copy stay, because
 *   opening the book online again should find them where they were left.
 *
 * This file has no React in it: the provider is `provider.tsx`.
 *
 * Files go through `expo-file-system/legacy`. The current API's downloads
 * do not take headers, and the file route answers `401` without the bearer
 * token, so the authenticated `downloadAsync` the legacy module still
 * ships is the one that can fetch a book at all.
 */
import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite'
import * as FileSystem from 'expo-file-system/legacy'
import type { BookFormat, BookSummary } from '../../../shared/books.ts'
import type {
  PositionDialect,
  ReaderAnnotation,
  ReadingProgress,
} from '../../../shared/reader.ts'
import { ApiError } from '../api.ts'
import {
  mergeAnnotationList,
  newerQueuedCreate,
  type QueuedCreate,
  type QueuedDelete,
  type QueuedProgress,
} from './queue.ts'
import { pruneCatalogue } from './prune.ts'
import { DATABASE_NAME, migrate } from './schema.ts'

/* -------------------------------------------------------------- database -- */

let storePromise: Promise<SQLiteDatabase> | null = null

/** The one database, opened and migrated once; a failure may be retried. */
export function openStore(): Promise<SQLiteDatabase> {
  if (storePromise === null) {
    storePromise = (async () => {
      const db = await openDatabaseAsync(DATABASE_NAME)
      await migrate(db)
      return db
    })().catch((failure: unknown) => {
      storePromise = null
      throw failure
    })
  }
  return storePromise
}

type Executor = Pick<SQLiteDatabase, 'runAsync' | 'getAllAsync' | 'getFirstAsync'>

const NO_IDS: ReadonlySet<string> = new Set<string>()

/* --------------------------------------------------------------- origin -- */

/** The key the store's server address is kept under, in `meta`. */
export const ORIGIN_KEY = 'origin'

/** The address whose book ids and queues these rows carry, or `null`. */
export async function getStoreOrigin(db: SQLiteDatabase): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM meta WHERE key = ?',
    [ORIGIN_KEY],
  )
  return row?.value ?? null
}

/**
 * Records the server this store belongs to. The address is the session's, so
 * a store that never wrote one (a fresh install, or an older database) is
 * claimed by the first address the phone stores (ADR-0079).
 */
export async function putStoreOrigin(db: SQLiteDatabase, origin: string): Promise<void> {
  await db.runAsync(
    `INSERT INTO meta (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [ORIGIN_KEY, origin],
  )
}

function parseJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T
  } catch {
    /* a row this build cannot read costs that row, never the store */
    return null
  }
}

/* ------------------------------------------------------------------ files -- */

/** What a downloader needs to fetch a book the way the API client would. */
export type FileSource = {
  fileUrl(id: number): string
  fileHeaders(): Record<string, string>
}

export function extensionForFormat(format: BookFormat): string {
  switch (format) {
    case 'pdf':
      return 'pdf'
    case 'azw3':
      return 'azw3'
    case 'epub':
      return 'epub'
  }
}

function requireDirectory(uri: string | null, what: string): string {
  if (uri === null) throw new Error(`This device has no ${what} directory.`)
  return uri
}

/** Where a saved book's bytes live for the life of the install. */
export function savedBookPath(bookId: number, format: BookFormat): string {
  const root = requireDirectory(FileSystem.documentDirectory, 'document')
  return `${root}books/${bookId}.${extensionForFormat(format)}`
}

/** Where an unsaved open lands: cache, evictable and deletable at will. */
export function cachedBookPath(bookId: number, format: BookFormat): string {
  const root = requireDirectory(FileSystem.cacheDirectory, 'cache')
  return `${root}books/${bookId}.${extensionForFormat(format)}`
}

async function ensureDirectory(uri: string): Promise<void> {
  const info = await FileSystem.getInfoAsync(uri)
  if (info.exists) {
    if (!info.isDirectory) throw new Error(`The books folder could not be opened: ${uri}`)
    return
  }
  await FileSystem.makeDirectoryAsync(uri, { intermediates: true })
}

export async function pathExists(uri: string): Promise<boolean> {
  const info = await FileSystem.getInfoAsync(uri)
  return info.exists && !info.isDirectory
}

/** Deletes a file if it is there; a missing file is already the goal. */
export async function deleteFile(uri: string): Promise<void> {
  await FileSystem.deleteAsync(uri, { idempotent: true })
}

export async function deleteFileQuietly(uri: string): Promise<void> {
  try {
    await deleteFile(uri)
  } catch {
    /* nothing to clean up */
  }
}

export type DownloadedFile = { uri: string; size: number }

/**
 * Downloads one book, authenticated, to `destUri`. The legacy download
 * resolves with the HTTP status instead of throwing on an error page, so a
 * non-success status deletes the partial file and throws it as an
 * `ApiError` — an error body saved as a book would open as corruption.
 */
export async function downloadBookTo(
  source: FileSource,
  bookId: number,
  destUri: string,
): Promise<DownloadedFile> {
  const slash = destUri.lastIndexOf('/')
  if (slash > 0) await ensureDirectory(destUri.slice(0, slash + 1))

  let result: FileSystem.FileSystemDownloadResult
  try {
    result = await FileSystem.downloadAsync(source.fileUrl(bookId), destUri, {
      headers: source.fileHeaders(),
    })
  } catch (failure) {
    await deleteFileQuietly(destUri)
    throw failure
  }

  if (result.status < 200 || result.status >= 300) {
    await deleteFileQuietly(destUri)
    throw new ApiError(
      result.status,
      result.status === 401
        ? 'unauthorized'
        : result.status === 0
          ? 'network_error'
          : 'server_error',
    )
  }

  const info = await FileSystem.getInfoAsync(destUri)
  return { uri: result.uri || destUri, size: info.exists ? info.size : 0 }
}

/* ------------------------------------------------------------- saved_book -- */

export type SavedBook = {
  bookId: number
  savedAt: number
  path: string
  size: number
}

type SavedBookRow = { book_id: number; saved_at: number; path: string; size: number }

function toSavedBook(row: SavedBookRow): SavedBook {
  return { bookId: row.book_id, savedAt: row.saved_at, path: row.path, size: row.size }
}

export async function putSavedBook(db: SQLiteDatabase, book: SavedBook): Promise<void> {
  await db.runAsync(
    `INSERT INTO saved_book (book_id, saved_at, path, size) VALUES (?, ?, ?, ?)
     ON CONFLICT(book_id) DO UPDATE SET
       saved_at = excluded.saved_at, path = excluded.path, size = excluded.size`,
    [book.bookId, book.savedAt, book.path, book.size],
  )
}

export async function getSavedBook(
  db: SQLiteDatabase,
  bookId: number,
): Promise<SavedBook | null> {
  const row = await db.getFirstAsync<SavedBookRow>(
    'SELECT book_id, saved_at, path, size FROM saved_book WHERE book_id = ?',
    [bookId],
  )
  return row ? toSavedBook(row) : null
}

export async function listSavedBooks(db: SQLiteDatabase): Promise<SavedBook[]> {
  const rows = await db.getAllAsync<SavedBookRow>(
    'SELECT book_id, saved_at, path, size FROM saved_book ORDER BY saved_at DESC, book_id DESC',
  )
  return rows.map(toSavedBook)
}

export async function deleteSavedBook(db: SQLiteDatabase, bookId: number): Promise<void> {
  await db.runAsync('DELETE FROM saved_book WHERE book_id = ?', [bookId])
}

/* -------------------------------------------------------------- catalogue -- */

type CatalogueRow = { book_id: number; json: string; added_at: number }

/**
 * Merges by id and prunes, in one transaction, so the copy on this phone is
 * never the union half-written. The prune keeps the newest `CATALOGUE_LIMIT`
 * rows, never a book this phone is keeping the bytes of, and — when `walkIds`
 * is given — nothing a complete walk of the library did not name (ADR-0079).
 */
export async function upsertCatalogueBooks(
  db: SQLiteDatabase,
  books: BookSummary[],
  /** The ids a walk of the whole library answered; its last page passes this. */
  walkIds?: ReadonlySet<number>,
): Promise<void> {
  if (books.length === 0 && walkIds === undefined) return
  await db.withExclusiveTransactionAsync(async (txn) => {
    for (const book of books) {
      await txn.runAsync(
        `INSERT INTO catalogue (book_id, json, added_at) VALUES (?, ?, ?)
         ON CONFLICT(book_id) DO UPDATE SET
           json = excluded.json, added_at = excluded.added_at`,
        [book.id, JSON.stringify(book), book.addedAt],
      )
    }
    await pruneCatalogue(txn, walkIds)
  })
}

export async function listCatalogue(db: SQLiteDatabase): Promise<BookSummary[]> {
  const rows = await db.getAllAsync<CatalogueRow>(
    'SELECT book_id, json, added_at FROM catalogue ORDER BY added_at DESC, book_id DESC',
  )
  const books: BookSummary[] = []
  for (const row of rows) {
    const book = parseJson<BookSummary>(row.json)
    if (book) books.push(book)
  }
  return books
}

/* --------------------------------------------------------------- position -- */

type PositionRow = {
  book_id: number
  cfi: string
  dialect: string | null
  fraction: number
  section: number
  href: string | null
  chapter_fraction: number | null
  capture: number
}

function toProgress(row: PositionRow): ReadingProgress {
  return {
    bookId: row.book_id,
    cfi: row.cfi,
    ...(row.dialect ? { dialect: row.dialect as PositionDialect } : {}),
    fraction: row.fraction,
    section: row.section,
    /* the chapter's resource, when the row that was stored carried one: an
     * absent href is not an empty one (ADR-0087) */
    ...(row.href ? { href: row.href } : {}),
    /* and the place inside it, absent rather than zero: a zero is the chapter's
     * first page and would be believed (ADR-0089) */
    ...(row.chapter_fraction !== null ? { chapterFraction: row.chapter_fraction } : {}),
    updatedAt: row.capture,
  }
}

/**
 * Writes a position and the capture it is exposed under. For an optimistic
 * write the capture is the client's; for a row the server returned it is
 * the server's `updatedAt`, which is what `position()` hands back.
 */
export async function putPosition(
  db: SQLiteDatabase,
  progress: ReadingProgress,
  capture: number,
): Promise<void> {
  await db.runAsync(
    `INSERT INTO position (book_id, cfi, dialect, fraction, section, href, chapter_fraction, capture)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(book_id) DO UPDATE SET
       cfi = excluded.cfi, dialect = excluded.dialect, fraction = excluded.fraction,
       section = excluded.section, href = excluded.href,
       chapter_fraction = excluded.chapter_fraction, capture = excluded.capture`,
    [
      progress.bookId,
      progress.cfi,
      progress.dialect ?? null,
      progress.fraction,
      progress.section,
      /* the winning write's href is the row's, NULL included: a stale resource
       * would name a chapter this position no longer points at */
      progress.href ?? null,
      /* the same for the place inside the chapter (ADR-0089) */
      progress.chapterFraction ?? null,
      capture,
    ],
  )
}

export async function getPosition(
  db: SQLiteDatabase,
  bookId: number,
): Promise<ReadingProgress | null> {
  const row = await db.getFirstAsync<PositionRow>(
    'SELECT book_id, cfi, dialect, fraction, section, href, chapter_fraction, capture FROM position WHERE book_id = ?',
    [bookId],
  )
  return row ? toProgress(row) : null
}

export async function listPositions(
  db: SQLiteDatabase,
): Promise<ReadonlyMap<number, ReadingProgress>> {
  const rows = await db.getAllAsync<PositionRow>(
    'SELECT book_id, cfi, dialect, fraction, section, href, chapter_fraction, capture FROM position',
  )
  return new Map(rows.map((row) => [row.book_id, toProgress(row)]))
}

/* ------------------------------------------------------------- annotations -- */

type AnnotationRow = {
  book_id: number
  id: string
  json: string
  created_at: number
  pending: number
  deleted_at: number | null
}

async function upsertAnnotationRow(
  db: Executor,
  annotation: ReaderAnnotation,
  pending: boolean,
): Promise<void> {
  await db.runAsync(
    `INSERT INTO annotation (book_id, id, json, created_at, pending, deleted_at)
     VALUES (?, ?, ?, ?, ?, NULL)
     ON CONFLICT(book_id, id) DO UPDATE SET
       json = excluded.json, created_at = excluded.created_at,
       pending = excluded.pending, deleted_at = NULL`,
    [
      annotation.bookId,
      annotation.id,
      JSON.stringify(annotation),
      annotation.createdAt,
      pending ? 1 : 0,
    ],
  )
}

export async function putAnnotation(
  db: Executor,
  annotation: ReaderAnnotation,
  pending: boolean,
): Promise<void> {
  await upsertAnnotationRow(db, annotation, pending)
}

export async function deleteAnnotationRow(
  db: Executor,
  bookId: number,
  id: string,
): Promise<void> {
  await db.runAsync('DELETE FROM annotation WHERE book_id = ? AND id = ?', [bookId, id])
}

export async function getAnnotationRow(
  db: Executor,
  bookId: number,
  id: string,
): Promise<{ annotation: ReaderAnnotation; pending: boolean } | null> {
  const row = await db.getFirstAsync<AnnotationRow>(
    'SELECT book_id, id, json, created_at, pending, deleted_at FROM annotation WHERE book_id = ? AND id = ?',
    [bookId, id],
  )
  if (!row || row.deleted_at !== null) return null
  const annotation = parseJson<ReaderAnnotation>(row.json)
  return annotation ? { annotation, pending: row.pending !== 0 } : null
}

export async function listAnnotationRows(
  db: SQLiteDatabase,
  bookId: number,
): Promise<ReaderAnnotation[]> {
  const rows = await db.getAllAsync<AnnotationRow>(
    `SELECT book_id, id, json, created_at, pending, deleted_at FROM annotation
     WHERE book_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id ASC`,
    [bookId],
  )
  const annotations: ReaderAnnotation[] = []
  for (const row of rows) {
    const annotation = parseJson<ReaderAnnotation>(row.json)
    if (annotation) annotations.push(annotation)
  }
  return annotations
}

/** Every book with stored annotations or a queued create, for a full load. */
export async function listAnnotationBookIds(db: SQLiteDatabase): Promise<number[]> {
  const rows = await db.getAllAsync<{ book_id: number }>(
    `SELECT book_id FROM annotation WHERE deleted_at IS NULL
     UNION SELECT book_id FROM queue_create`,
  )
  return rows.map((row) => row.book_id)
}

/**
 * Every id whose row the library has not accepted: a create still queued, or
 * one it refused for good and this phone kept. The cards mark both as
 * *Not synced* — the second because it really is not in the library, and it is
 * the only place its text exists (ADR-0073).
 */
export async function listUnsentAnnotationIds(db: SQLiteDatabase): Promise<string[]> {
  const rows = await db.getAllAsync<{ id: string }>(
    'SELECT id FROM annotation WHERE pending <> 0 AND deleted_at IS NULL',
  )
  return rows.map((row) => row.id)
}

/**
 * Replaces a book's stored copy with the list the library just answered
 * with. Rows still queued as creates survive — the server list cannot know
 * them, and a `live` entry's own text is newer than the copy that list holds —
 * and rows queued for deletion are dropped rather than stored, so
 * the subtraction at read time is the only thing hiding them. A row the
 * library never accepted survives too, and so does an id a flush stored after
 * this request left: the answer was computed before that row existed
 * (ADR-0073).
 */
export async function replaceAnnotations(
  db: SQLiteDatabase,
  bookId: number,
  annotations: ReaderAnnotation[],
  /** When the list request started; a row created since then may not be in it. */
  keepCreatedAfter?: number,
  /** Ids a flush stored after this request started, see `SyncedIds`. */
  keepIds: ReadonlySet<string> = NO_IDS,
): Promise<void> {
  await db.withExclusiveTransactionAsync(async (txn) => {
    const createRows = await txn.getAllAsync<{ id: string }>(
      'SELECT id FROM queue_create WHERE book_id = ?',
      [bookId],
    )
    const createIds = new Set(createRows.map((row) => row.id))
    const deleteRows = await txn.getAllAsync<{ id: string }>(
      'SELECT id FROM queue_delete WHERE book_id = ?',
      [bookId],
    )
    const deleteIds = new Set(deleteRows.map((row) => row.id))

    const existing = await txn.getAllAsync<{
      id: string
      created_at: number
      pending: number
    }>('SELECT id, created_at, pending FROM annotation WHERE book_id = ?', [bookId])
    const incomingIds = new Set(annotations.map((annotation) => annotation.id))
    for (const row of existing) {
      const createdDuringTheRead =
        keepCreatedAfter !== undefined && row.created_at >= keepCreatedAfter
      const keep =
        incomingIds.has(row.id) ||
        createIds.has(row.id) ||
        keepIds.has(row.id) ||
        createdDuringTheRead ||
        /* the library refused it: there is no queue entry left to speak for
         * this row, and the list is not where it would reappear */
        row.pending !== 0
      if (!keep) {
        await txn.runAsync('DELETE FROM annotation WHERE book_id = ? AND id = ?', [
          bookId,
          row.id,
        ])
      }
    }

    for (const annotation of annotations) {
      if (deleteIds.has(annotation.id)) {
        await txn.runAsync('DELETE FROM annotation WHERE book_id = ? AND id = ?', [
          bookId,
          annotation.id,
        ])
        continue
      }
      if (createIds.has(annotation.id)) {
        /* The queue holds this id's newest text: a create still waiting, or a
         * patch. The list was computed before that text reached the library,
         * so storing its copy would put the older words back on screen until
         * the next pass (ADR-0073); the local row is left as it is. */
        continue
      }
      await upsertAnnotationRow(txn, annotation, false)
    }
  })
}

/* --------------------------------------------------------------- the queues -- */

type QueueProgressRow = { book_id: number; json: string; capture: number }
type QueueCreateRow = {
  id: string
  book_id: number
  json: string
  capture: number
  live: number
}
type QueueDeleteRow = { book_id: number; id: string; deleted_at: number }

export async function putQueuedProgress(
  db: SQLiteDatabase,
  entry: QueuedProgress,
): Promise<void> {
  await db.runAsync(
    `INSERT INTO queue_progress (book_id, json, capture) VALUES (?, ?, ?)
     ON CONFLICT(book_id) DO UPDATE SET json = excluded.json, capture = excluded.capture`,
    [entry.bookId, JSON.stringify(entry.progress), entry.capture],
  )
}

export async function getQueuedProgress(
  db: SQLiteDatabase,
  bookId: number,
): Promise<QueuedProgress | null> {
  const row = await db.getFirstAsync<QueueProgressRow>(
    'SELECT book_id, json, capture FROM queue_progress WHERE book_id = ?',
    [bookId],
  )
  if (!row) return null
  const progress = parseJson<QueuedProgress['progress']>(row.json)
  return progress ? { bookId: row.book_id, progress, capture: row.capture } : null
}

export async function listQueuedProgress(db: SQLiteDatabase): Promise<QueuedProgress[]> {
  const rows = await db.getAllAsync<QueueProgressRow>(
    'SELECT book_id, json, capture FROM queue_progress ORDER BY capture ASC, book_id ASC',
  )
  const entries: QueuedProgress[] = []
  for (const row of rows) {
    const progress = parseJson<QueuedProgress['progress']>(row.json)
    if (progress) entries.push({ bookId: row.book_id, progress, capture: row.capture })
  }
  return entries
}

/** Removes a queued write only if it is still the entry that was flushed. */
export async function deleteQueuedProgress(
  db: SQLiteDatabase,
  bookId: number,
  capture: number,
): Promise<void> {
  await db.runAsync('DELETE FROM queue_progress WHERE book_id = ? AND capture = ?', [
    bookId,
    capture,
  ])
}

export async function putQueuedCreate(
  db: Executor,
  entry: QueuedCreate,
): Promise<void> {
  await db.runAsync(
    `INSERT INTO queue_create (id, book_id, json, capture, live) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       book_id = excluded.book_id, json = excluded.json, capture = excluded.capture,
       live = excluded.live`,
    [
      entry.id,
      entry.bookId,
      JSON.stringify(entry.annotation),
      entry.capture,
      entry.live ? 1 : 0,
    ],
  )
}

/** Rewrites a queued create after a patch, keeping its original capture. */
export async function updateQueuedCreate(
  db: Executor,
  annotation: ReaderAnnotation,
): Promise<void> {
  await db.runAsync('UPDATE queue_create SET json = ? WHERE id = ?', [
    JSON.stringify(annotation),
    annotation.id,
  ])
}

/** Records that the library holds this row, so every later replay is a patch. */
export async function markQueuedCreateLive(db: Executor, id: string): Promise<void> {
  await db.runAsync('UPDATE queue_create SET live = 1 WHERE id = ?', [id])
}

export async function getQueuedCreate(
  db: Executor,
  id: string,
): Promise<QueuedCreate | null> {
  const row = await db.getFirstAsync<QueueCreateRow>(
    'SELECT id, book_id, json, capture, live FROM queue_create WHERE id = ?',
    [id],
  )
  if (!row) return null
  const annotation = parseJson<ReaderAnnotation>(row.json)
  return annotation
    ? {
        id: row.id,
        bookId: row.book_id,
        annotation,
        capture: row.capture,
        live: row.live !== 0,
      }
    : null
}

export async function listQueuedCreates(
  db: SQLiteDatabase,
  bookId?: number,
): Promise<QueuedCreate[]> {
  const rows =
    bookId === undefined
      ? await db.getAllAsync<QueueCreateRow>(
          'SELECT id, book_id, json, capture, live FROM queue_create ORDER BY capture ASC, id ASC',
        )
      : await db.getAllAsync<QueueCreateRow>(
          'SELECT id, book_id, json, capture, live FROM queue_create WHERE book_id = ? ORDER BY capture ASC, id ASC',
          [bookId],
        )
  const entries: QueuedCreate[] = []
  for (const row of rows) {
    const annotation = parseJson<ReaderAnnotation>(row.json)
    if (annotation) {
      entries.push({
        id: row.id,
        bookId: row.book_id,
        annotation,
        capture: row.capture,
        live: row.live !== 0,
      })
    }
  }
  return entries
}

export async function deleteQueuedCreate(db: Executor, id: string): Promise<void> {
  await db.runAsync('DELETE FROM queue_create WHERE id = ?', [id])
}

export async function putQueuedDelete(
  db: Executor,
  entry: QueuedDelete,
): Promise<void> {
  await db.runAsync(
    `INSERT INTO queue_delete (book_id, id, deleted_at) VALUES (?, ?, ?)
     ON CONFLICT(book_id, id) DO UPDATE SET deleted_at = excluded.deleted_at`,
    [entry.bookId, entry.id, entry.deletedAt],
  )
}

export async function listQueuedDeletes(
  db: SQLiteDatabase,
  bookId?: number,
): Promise<QueuedDelete[]> {
  const rows =
    bookId === undefined
      ? await db.getAllAsync<QueueDeleteRow>(
          'SELECT book_id, id, deleted_at FROM queue_delete ORDER BY deleted_at ASC, book_id ASC, id ASC',
        )
      : await db.getAllAsync<QueueDeleteRow>(
          'SELECT book_id, id, deleted_at FROM queue_delete WHERE book_id = ? ORDER BY deleted_at ASC, id ASC',
          [bookId],
        )
  return rows.map((row) => ({ bookId: row.book_id, id: row.id, deletedAt: row.deleted_at }))
}

export async function deleteQueuedDelete(
  db: Executor,
  bookId: number,
  id: string,
): Promise<void> {
  await db.runAsync('DELETE FROM queue_delete WHERE book_id = ? AND id = ?', [bookId, id])
}

export type QueueCounts = { creates: number; deletes: number; progress: number }

async function countTable(db: SQLiteDatabase, table: string): Promise<number> {
  const row = await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)
  return row?.n ?? 0
}

export async function countQueues(db: SQLiteDatabase): Promise<QueueCounts> {
  return {
    creates: await countTable(db, 'queue_create'),
    deletes: await countTable(db, 'queue_delete'),
    progress: await countTable(db, 'queue_progress'),
  }
}

/** Every snapshot and every queued write, and the origin itself: a different
 * server starts empty, and the next address claims the store (ADR-0079). */
export async function clearStore(db: SQLiteDatabase): Promise<void> {
  for (const table of [
    'queue_create',
    'queue_delete',
    'queue_progress',
    'annotation',
    'position',
    'catalogue',
    'saved_book',
    'meta',
  ] as const) {
    await db.runAsync(`DELETE FROM ${table}`)
  }
}

/** The saved copies and the transient opens; both are this app's own dirs. */
export async function deleteStoredFiles(): Promise<void> {
  for (const root of [FileSystem.documentDirectory, FileSystem.cacheDirectory]) {
    if (!root) continue
    await FileSystem.deleteAsync(`${root}books/`, { idempotent: true }).catch(
      () => undefined,
    )
  }
}

/**
 * The list a reader sees for one book: stored rows plus queued creates
 * minus queued deletes, newest first (see `mergeAnnotationList`).
 */
export async function visibleAnnotations(
  db: SQLiteDatabase,
  bookId: number,
): Promise<ReaderAnnotation[]> {
  const stored = await listAnnotationRows(db, bookId)
  const creates = (await listQueuedCreates(db, bookId)).map((entry) => entry.annotation)
  const deletes = await listQueuedDeletes(db, bookId)
  return mergeAnnotationList(
    stored,
    creates,
    new Set(deletes.map((entry) => entry.id)),
  )
}

/* ---------------------------------------------- annotation writes, durably -- */

/**
 * Runs the two rows one annotation change owns as one write. `withTransactionAsync`
 * shares the connection, so a statement issued from elsewhere can land in the
 * middle; the exclusive transaction opens its own connection and cannot.
 */
async function inExclusive(
  db: SQLiteDatabase,
  work: (txn: Executor) => Promise<void>,
): Promise<void> {
  await db.withExclusiveTransactionAsync(async (txn) => {
    await work(txn)
  })
}

/**
 * A create and the queue entry that will send it, in one durable step and the
 * entry first: a process killed in between leaves an entry the next flush
 * replays (idempotent by id, ADR-0037) instead of a row no queue will ever
 * send (ADR-0073).
 */
export async function commitAnnotationCreate(
  db: SQLiteDatabase,
  entry: QueuedCreate,
): Promise<void> {
  await inExclusive(db, async (txn) => {
    await putQueuedCreate(txn, entry)
    await upsertAnnotationRow(txn, entry.annotation, true)
  })
}

/** A patch to a create still queued, written to the entry and the row together. */
export async function commitAnnotationEdit(
  db: SQLiteDatabase,
  annotation: ReaderAnnotation,
): Promise<void> {
  await inExclusive(db, async (txn) => {
    await updateQueuedCreate(txn, annotation)
    await upsertAnnotationRow(txn, annotation, true)
  })
}

/**
 * A removal and the tombstone's queue entry, the entry first for the same
 * reason: a kill leaves the library still to be told, never the row gone with
 * nothing left to say it (ADR-0040, ADR-0073).
 */
export async function commitAnnotationDelete(
  db: SQLiteDatabase,
  entry: QueuedDelete,
): Promise<void> {
  await inExclusive(db, async (txn) => {
    await putQueuedDelete(txn, entry)
    await deleteAnnotationRow(txn, entry.bookId, entry.id)
  })
}

/**
 * The library took the create: `sent` is the snapshot its answer settles. The
 * queue entry is cleared only when the copy queued now is still that snapshot:
 * an edit that landed while the request was in flight is the owner's newer
 * word, and deleting it here would throw away the only place that text exists
 * (ADR-0073). Such an entry stays queued **as a patch** — the row is live on
 * the library now, and a replayed POST would answer with the stored, older
 * copy and change nothing.
 */
export async function commitAnnotationSent(
  db: SQLiteDatabase,
  sent: QueuedCreate,
  answer: ReaderAnnotation,
): Promise<void> {
  await inExclusive(db, async (txn) => {
    const queued = await getQueuedCreate(txn, sent.id)
    const newer = newerQueuedCreate(sent, queued)
    if (newer !== null) {
      await markQueuedCreateLive(txn, sent.id)
      await upsertAnnotationRow(txn, newer.annotation, true)
      return
    }
    await deleteQueuedCreate(txn, sent.id)
    await upsertAnnotationRow(txn, answer, false)
  })
}

/**
 * The library holds this create's row: record it before the patch derived
 * from a newer copy is attempted, so a patch that never gets an answer leaves
 * an entry the next pass replays as a patch instead of as a create.
 */
export async function commitAnnotationLive(
  db: SQLiteDatabase,
  entry: QueuedCreate,
): Promise<void> {
  await inExclusive(db, async (txn) => {
    await markQueuedCreateLive(txn, entry.id)
    await upsertAnnotationRow(txn, entry.annotation, true)
  })
}

/** The id is settled elsewhere: the create's entry and the local row both go. */
export async function commitAnnotationGone(
  db: SQLiteDatabase,
  entry: QueuedCreate,
): Promise<void> {
  await inExclusive(db, async (txn) => {
    await deleteQueuedCreate(txn, entry.id)
    await deleteAnnotationRow(txn, entry.bookId, entry.id)
  })
}

/** The library recorded the removal (or never had the row): both go together. */
export async function commitAnnotationRemoved(
  db: SQLiteDatabase,
  entry: QueuedDelete,
): Promise<void> {
  await inExclusive(db, async (txn) => {
    await deleteQueuedDelete(txn, entry.bookId, entry.id)
    await deleteAnnotationRow(txn, entry.bookId, entry.id)
  })
}
