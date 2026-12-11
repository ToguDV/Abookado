/*
 * Offline reading, as the rest of the app sees it.
 *
 * The store is SQLite plus files (`store.ts`): book bytes under the
 * document directory for books the owner saved, under the cache directory
 * for an open that was never saved, and every snapshot and queued write as
 * a row. This provider holds the loaded copy in React state — saved ids,
 * pending creates, positions, annotations and the catalogue — and writes
 * through to the store first, so a position or a highlight made with no
 * network is on this phone before it is anywhere else.
 *
 * Queued writes are replayed by `sync.ts` on a single flight: when the
 * network comes back, when the app returns to the foreground, when a
 * session first becomes available, on mount if anything is waiting, and
 * every thirty seconds while online work remains. A `401` stops the flush
 * and leaves the queues untouched; the session provider owns signing out.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from 'react'
import { AppState } from 'react-native'
import { useNetworkState } from 'expo-network'
import type { SQLiteDatabase } from 'expo-sqlite'
import type { BookDetail, BookSummary } from '../../../shared/books.ts'
import type {
  CreateAnnotationRequest,
  ReaderAnnotation,
  ReadingProgress,
  SaveProgressRequest,
  UpdateAnnotationRequest,
} from '../../../shared/reader.ts'
import { ApiError } from '../api.ts'
import { mintId } from '../ids.ts'
import { useSession } from '../session'
import {
  applyAnnotationPatch,
  captureOfProgress,
  mergeQueuedProgress,
  optimisticAnnotation,
  progressCapture,
  shouldAdoptServerProgress,
} from './queue.ts'
import * as store from './store.ts'
import { flushAllQueues } from './sync.ts'

export type OfflineApi = {
  /** The local store is open and its rows are loaded. */
  ready: boolean
  /** The phone believes it has a network. A failure is still possible. */
  online: boolean
  /** Book ids whose bytes are on this phone. */
  saved: ReadonlySet<number>
  /** Annotation ids created here and not yet accepted by the server (ADR-0037). */
  pending: ReadonlySet<string>
  pendingCount: number
  /** The last position stored on this phone, or `null`. */
  position(bookId: number): ReadingProgress | null
  /**
   * Reconciles the library's stored position with the one this phone holds,
   * adopting the newer capture (and returning whichever row is now the truth)
   * unless an unsent local write owns the book. Called on every reader open, so
   * opening a book never overwrites a newer position from another device.
   */
  reconcileProgress(
    bookId: number,
    server: ReadingProgress | null,
  ): Promise<ReadingProgress | null>
  /** The annotations this phone knows, pending creates included. */
  annotations(bookId: number): ReaderAnnotation[]
  /** The last catalogue this phone saw, newest first, for an offline shelf. */
  catalogue(): BookSummary[]
  /** Keeps a page the library just fetched, so a dead network still shows it. */
  rememberCatalogue(books: BookSummary[]): Promise<void>
  save(book: BookDetail): Promise<void>
  remove(bookId: number): Promise<void>
  /** Stores a position locally and queues the write when the network is down. */
  saveProgress(bookId: number, progress: SaveProgressRequest): Promise<void>
  /** Keeps the list a reader just fetched, so an offline open still paints it. */
  rememberAnnotations(
    bookId: number,
    annotations: ReaderAnnotation[],
    /** When the request started; a row created since then is not lost. */
    keepCreatedAfter?: number,
  ): Promise<void>
  /** Creates locally first; the returned row carries the client-minted id. */
  createAnnotation(
    bookId: number,
    draft: CreateAnnotationRequest,
  ): Promise<ReaderAnnotation>
  updateAnnotation(
    bookId: number,
    annotationId: string,
    patch: UpdateAnnotationRequest,
  ): Promise<void>
  deleteAnnotation(bookId: number, annotationId: string, deletedAt: number): Promise<void>
  /** Replays the queues; a no-op while the phone is offline. */
  flush(): Promise<void>
  /** A `file://` URI the reader engine can open. */
  openFile(book: BookDetail): Promise<string>
  /** Re-reads the store after a write from elsewhere (a sync, a save). */
  refresh(): Promise<void>
  /** Forgets every row and every saved file: the address changed. */
  reset(): Promise<void>
}

const OfflineContext = createContext<OfflineApi | null>(null)

/** How long a queued write waits before trying again while online. */
const RETRY_MS = 30_000

export function OfflineProvider({ children }: { children: ReactNode }): JSX.Element {
  const [ready, setReady] = useState(false)
  const [saved, setSaved] = useState<ReadonlySet<number>>(() => new Set<number>())
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set<string>())
  const [pendingCount, setPendingCount] = useState(0)
  const [positions, setPositions] = useState<ReadonlyMap<number, ReadingProgress>>(
    () => new Map<number, ReadingProgress>(),
  )
  const [annotationRows, setAnnotationRows] = useState<
    ReadonlyMap<number, ReaderAnnotation[]>
  >(() => new Map<number, ReaderAnnotation[]>())
  const [catalogueRows, setCatalogueRows] = useState<BookSummary[]>([])
  const { api, signOut } = useSession()

  const network = useNetworkState()
  /* `undefined` is "not measured yet": a phone that has not answered is not offline */
  const online = network.isConnected !== false && network.isInternetReachable !== false

  const dbRef = useRef<SQLiteDatabase | null>(null)
  const apiRef = useRef(api)
  apiRef.current = api
  const onlineRef = useRef(online)
  onlineRef.current = online
  /* one flush at a time: the online flip, the foreground event, the retry
   * timer and a manual flush all reach for it */
  const flushingRef = useRef(false)

  const requireDb = useCallback(async (): Promise<SQLiteDatabase> => {
    if (dbRef.current !== null) return dbRef.current
    const db = await store.openStore()
    dbRef.current = db
    return db
  }, [])

  /** Re-reads every snapshot the screens draw from. Returns the queue depth. */
  const loadState = useCallback(
    async (explicitDb?: SQLiteDatabase): Promise<number> => {
      const db = explicitDb ?? dbRef.current ?? (await store.openStore())
      dbRef.current = db

      const savedBooks = await store.listSavedBooks(db)
      const creates = await store.listQueuedCreates(db)
      const counts = await store.countQueues(db)
      const positionMap = await store.listPositions(db)
      const catalogueList = await store.listCatalogue(db)
      const bookIds = await store.listAnnotationBookIds(db)
      const grouped = new Map<number, ReaderAnnotation[]>()
      for (const bookId of bookIds) {
        grouped.set(bookId, await store.visibleAnnotations(db, bookId))
      }

      setReady(true)
      setSaved(new Set(savedBooks.map((book) => book.bookId)))
      setPending(new Set(creates.map((entry) => entry.id)))
      setPendingCount(counts.creates + counts.deletes + counts.progress)
      setPositions(positionMap)
      setCatalogueRows(catalogueList)
      setAnnotationRows(grouped)
      return counts.creates + counts.deletes + counts.progress
    },
    [],
  )

  const refreshBookAnnotations = useCallback(async (bookId: number) => {
    const db = dbRef.current
    if (db === null) return
    const rows = await store.visibleAnnotations(db, bookId)
    setAnnotationRows((previous) => new Map(previous).set(bookId, rows))
  }, [])

  const flush = useCallback(async () => {
    if (flushingRef.current) return
    const db = dbRef.current
    const client = apiRef.current
    if (db === null || client === null || !onlineRef.current) return
    flushingRef.current = true
    try {
      await flushAllQueues(db, client)
    } catch {
      /* the queues keep their entries, and the next trigger retries them */
    } finally {
      flushingRef.current = false
      try {
        await loadState(db)
      } catch {
        /* the next refresh reads the store again */
      }
    }
  }, [loadState])

  const refresh = useCallback(async () => {
    await loadState()
  }, [loadState])

  /* Only "change server" calls this, and it does so before forgetting the
     address: the bytes, the catalogue, the positions and the queues all
     belong to the server that minted them. */
  const reset = useCallback(async () => {
    const db = await requireDb()
    await store.clearStore(db)
    await store.deleteStoredFiles()
    setSaved(new Set<number>())
    setPending(new Set<string>())
    setPendingCount(0)
    setPositions(new Map<number, ReadingProgress>())
    setAnnotationRows(new Map<number, ReaderAnnotation[]>())
    setCatalogueRows([])
  }, [requireDb])

  /* Open the store, load it, and replay anything a previous run left queued. */
  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const db = await requireDb()
        if (!active) return
        await loadState(db)
        if (!active) return
        setReady(true)
        if (onlineRef.current && apiRef.current !== null) void flush()
      } catch {
        /* `ready` stays false and the screens keep their offline actions off */
      }
    })()
    return () => {
      active = false
    }
  }, [flush, loadState, requireDb])

  /* The network coming back is the moment queued writes can go out. */
  const previousOnlineRef = useRef<boolean | null>(null)
  useEffect(() => {
    const wasOnline = previousOnlineRef.current
    previousOnlineRef.current = online
    if (online && wasOnline === false) void flush()
  }, [online, flush])

  /* A session that lands after the store opened gets the same first flush. */
  const hadApiRef = useRef(false)
  useEffect(() => {
    if (api === null) {
      hadApiRef.current = false
      return
    }
    if (!hadApiRef.current) {
      hadApiRef.current = true
      if (ready) void flush()
    }
  }, [api, ready, flush])

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void flush()
    })
    return () => subscription.remove()
  }, [flush])

  /* A write queued while the app stayed online — the server was down, not
   * the network — has no event to wait for, so it is retried on a timer. */
  useEffect(() => {
    if (!online || pendingCount === 0) return
    const timer = setInterval(() => void flush(), RETRY_MS)
    return () => clearInterval(timer)
  }, [online, pendingCount, flush])

  const save = useCallback(
    async (book: BookDetail) => {
      const client = apiRef.current
      if (client === null) throw new Error('save needs a signed-in session')
      const db = await requireDb()

      const dest = store.savedBookPath(book.id, book.format)
      let downloaded: store.DownloadedFile
      try {
        downloaded = await store.downloadBookTo(client, book.id, dest)
      } catch (failure) {
        /* a download never passes through the API client, so its `401` has
           no session callback of its own: say the token is dead here */
        if (failure instanceof ApiError && failure.status === 401) {
          void signOut()
          return
        }
        throw failure
      }
      await store.putSavedBook(db, {
        bookId: book.id,
        savedAt: Date.now(),
        path: downloaded.uri,
        size: downloaded.size > 0 ? downloaded.size : book.size,
      })
      await store.upsertCatalogueBooks(db, [book])

      /* Reading this book offline includes the highlights it already has:
       * read the list now, while the library is reachable, best effort — a
       * list that cannot be read must not fail a save that already landed. */
      try {
        const requestedAt = Date.now()
        const rows = await client.listAnnotations(book.id)
        await store.replaceAnnotations(db, book.id, rows, requestedAt)
      } catch {
        /* the bytes are saved; an offline open lists what it last read */
      }

      await loadState(db)
    },
    [loadState, requireDb, signOut],
  )

  const remove = useCallback(
    async (bookId: number) => {
      const db = await requireDb()
      const savedBook = await store.getSavedBook(db, bookId)
      if (savedBook !== null) {
        /* the file goes first: if it cannot, the row stays so a retry can */
        await store.deleteFile(savedBook.path)
        await store.deleteSavedBook(db, bookId)
      }
      /* position, annotations and the catalogue copy stay on purpose */
      await loadState(db)
    },
    [loadState, requireDb],
  )

  const openFile = useCallback(
    async (book: BookDetail): Promise<string> => {
      try {
        const db = await requireDb()
        const savedBook = await store.getSavedBook(db, book.id)
        if (savedBook !== null && (await store.pathExists(savedBook.path))) {
          return savedBook.path
        }
      } catch {
        /* an unopenable store still leaves the download path below */
      }

      const client = apiRef.current
      if (client === null) {
        throw new Error(`Book ${book.id} is not saved on this device and there is no signed-in session`)
      }
      const dest = store.cachedBookPath(book.id, book.format)
      try {
        const downloaded = await store.downloadBookTo(client, book.id, dest)
        return downloaded.uri
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) void signOut()
        throw failure
      }
    },
    [requireDb, signOut],
  )

  const position = useCallback(
    (bookId: number): ReadingProgress | null => positions.get(bookId) ?? null,
    [positions],
  )

  const reconcileProgress = useCallback(
    async (
      bookId: number,
      server: ReadingProgress | null,
    ): Promise<ReadingProgress | null> => {
      const db = await requireDb()
      const local = await store.getPosition(db, bookId)
      if (server === null) return local

      const queued = await store.getQueuedProgress(db, bookId)
      const capture = captureOfProgress(server)

      /* An unsent write this phone captured after the library's row is the one
       * to keep: the library has not heard it yet. A queued write the library
       * has already outlived would be refused by the server, so it is dropped
       * here instead of replaying an older position over a newer one. */
      if (queued !== null && (local === null || local.updatedAt >= capture)) {
        return local
      }
      if (!shouldAdoptServerProgress(local, server)) return local
      if (queued !== null) {
        await store.deleteQueuedProgress(db, bookId, queued.capture)
      }

      /* The library's row wins: store it under the capture it was written with,
       * not the server's arrival clock, so the next comparison is like for
       * like. `position()` exposes that capture as `updatedAt`. */
      const adopted: ReadingProgress = { ...server, updatedAt: capture }
      await store.putPosition(db, adopted, capture)
      await loadState(db)
      return adopted
    },
    [loadState, requireDb],
  )

  const annotations = useCallback(
    (bookId: number): ReaderAnnotation[] => annotationRows.get(bookId) ?? [],
    [annotationRows],
  )

  const catalogue = useCallback((): BookSummary[] => catalogueRows, [catalogueRows])

  const rememberCatalogue = useCallback(
    async (books: BookSummary[]) => {
      const db = await requireDb()
      await store.upsertCatalogueBooks(db, books)
      setCatalogueRows(await store.listCatalogue(db))
    },
    [requireDb],
  )

  const saveProgress = useCallback(
    async (bookId: number, progress: SaveProgressRequest) => {
      const db = await requireDb()
      const capture = progressCapture(progress)
      const normalized: SaveProgressRequest = { ...progress, updatedAt: capture }

      const existing = await store.getQueuedProgress(db, bookId)
      const winner = mergeQueuedProgress(existing, { bookId, progress: normalized, capture })
      /* a capture older than the queued one is dropped here, not sent and
       * refused later — and it must not overwrite the newer position either */
      if (existing !== null && winner === existing) return

      await store.putQueuedProgress(db, winner)
      await store.putPosition(
        db,
        {
          bookId,
          cfi: normalized.cfi,
          ...(normalized.dialect ? { dialect: normalized.dialect } : {}),
          fraction: normalized.fraction,
          section: normalized.section,
          updatedAt: capture,
        },
        capture,
      )
      await loadState(db)
      if (onlineRef.current && apiRef.current !== null) void flush()
    },
    [flush, loadState, requireDb],
  )

  const rememberAnnotations = useCallback(
    async (bookId: number, rows: ReaderAnnotation[], keepCreatedAfter?: number) => {
      const db = await requireDb()
      await store.replaceAnnotations(db, bookId, rows, keepCreatedAfter)
      await refreshBookAnnotations(bookId)
    },
    [refreshBookAnnotations, requireDb],
  )

  const createAnnotation = useCallback(
    async (bookId: number, draft: CreateAnnotationRequest): Promise<ReaderAnnotation> => {
      const db = await requireDb()
      const id = draft.id ?? mintId()
      const createdAt = draft.createdAt ?? Date.now()
      const annotation = optimisticAnnotation(bookId, draft, id, createdAt)

      await store.putAnnotation(db, annotation, true)
      await store.putQueuedCreate(db, { id, bookId, annotation, capture: createdAt })
      await loadState(db)
      if (onlineRef.current && apiRef.current !== null) void flush()
      return annotation
    },
    [flush, loadState, requireDb],
  )

  const updateAnnotation = useCallback(
    async (bookId: number, annotationId: string, patch: UpdateAnnotationRequest) => {
      const db = await requireDb()

      /* a create still waiting carries the patch instead of a second call */
      const queued = await store.getQueuedCreate(db, annotationId)
      if (queued !== null && queued.bookId === bookId) {
        const patched = applyAnnotationPatch(queued.annotation, patch)
        await store.updateQueuedCreate(db, patched)
        await store.putAnnotation(db, patched, true)
        await refreshBookAnnotations(bookId)
        return
      }

      const client = apiRef.current
      if (client === null) throw new Error('updateAnnotation needs a signed-in session')
      const stored = await client.updateAnnotation(bookId, annotationId, patch)
      await store.putAnnotation(db, stored, false)
      await refreshBookAnnotations(bookId)
    },
    [refreshBookAnnotations, requireDb],
  )

  const deleteAnnotation = useCallback(
    async (bookId: number, annotationId: string, deletedAt: number) => {
      const db = await requireDb()
      await store.deleteAnnotationRow(db, bookId, annotationId)
      await store.putQueuedDelete(db, { bookId, id: annotationId, deletedAt })
      await loadState(db)
      /* the queue is the call: the flush sends the tombstone when it can */
      if (onlineRef.current && apiRef.current !== null) void flush()
    },
    [flush, loadState, requireDb],
  )

  const value = useMemo<OfflineApi>(
    () => ({
      ready,
      online,
      saved,
      pending,
      pendingCount,
      position,
      reconcileProgress,
      annotations,
      catalogue,
      rememberCatalogue,
      save,
      remove,
      saveProgress,
      rememberAnnotations,
      createAnnotation,
      updateAnnotation,
      deleteAnnotation,
      flush,
      openFile,
      refresh,
      reset,
    }),
    [
      ready,
      online,
      saved,
      pending,
      pendingCount,
      position,
      reconcileProgress,
      annotations,
      catalogue,
      rememberCatalogue,
      save,
      remove,
      saveProgress,
      rememberAnnotations,
      createAnnotation,
      updateAnnotation,
      deleteAnnotation,
      flush,
      openFile,
      refresh,
      reset,
    ],
  )

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>
}

export function useOffline(): OfflineApi {
  const offline = useContext(OfflineContext)
  if (!offline) throw new Error('useOffline must be used inside <OfflineProvider>')
  return offline
}
