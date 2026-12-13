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
 * Queued writes are replayed by `sync.ts` on a single flight: when the app
 * returns to the foreground, when a session first becomes available, on mount
 * if anything is waiting, when the phone's network comes back, and every
 * thirty seconds while a write is still queued. A `401` stops the flush and
 * leaves the queues untouched; the session provider owns signing out.
 *
 * The platform's internet check is not evidence about the library: a server on
 * the same LAN, behind a VPN with no upstream or in a captive portal answers
 * every read while `isInternetReachable` stays false, so a pass is attempted
 * whenever there is a session and a store — a request that really fails is a
 * retryable network error, and the queue keeps its entries (ADR-0073).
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
  isSameStoreGeneration,
  leaveServer,
  mergeQueuedProgress,
  optimisticAnnotation,
  progressCapture,
  reconcileStore,
  rememberSyncedIds,
  resetStore,
  shouldAdoptServerProgress,
  takeSyncedIds,
  type LeaveServerOptions,
  type ResetOutcome,
  type SyncedIds,
  type TrackedWrite,
} from './queue.ts'
import * as store from './store.ts'
import { flushAllQueues, type FlushAllResult } from './sync.ts'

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
  /**
   * Keeps a page the library just fetched, so a dead network still shows it.
   * `walkedIds` is the one authoritative form: the ids a walk of the whole
   * library saw, which lets the copy drop books the library no longer has
   * (never a saved one). A search or a chip passes nothing (ADR-0079).
   */
  rememberCatalogue(books: BookSummary[], walkedIds?: readonly number[]): Promise<void>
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
  /**
   * An edit is capture-ordered on the server (ADR-0078): the answer says
   * whether it landed, and `annotation` is the row that stands either way.
   */
  updateAnnotation(
    bookId: number,
    annotationId: string,
    patch: UpdateAnnotationRequest,
  ): Promise<{ annotation: ReaderAnnotation; applied: boolean }>
  deleteAnnotation(bookId: number, annotationId: string, deletedAt: number): Promise<void>
  /**
   * Replays the queues and answers what the pass settled, so a caller can say
   * that the library refused something instead of leaving the count to fall
   * in silence (ADR-0037, ADR-0040, ADR-0073). `null` when there was nothing
   * to try — no store, no session — and the running pass when one is already
   * in flight.
   */
  flush(): Promise<FlushAllResult | null>
  /** A `file://` URI the reader engine can open. */
  openFile(book: BookDetail): Promise<string>
  /** Re-reads the store after a write from elsewhere (a sync, a save). */
  refresh(): Promise<void>
  /**
   * The server these rows belong to, read from the store as it is now. A store
   * that never recorded one is claimed with the address the phone stores —
   * valid or not, because an address this build cannot read still names the
   * server the rows came from — so the Change-server screens ask this rather
   * than trusting their own copy (ADR-0079).
   */
  origin(): Promise<string | null>
  /**
   * Leaves the server whose rows this store carries: the queued writes are
   * flushed first and the store is emptied only when nothing is left waiting.
   * `refused` means the change must not happen yet, and the report says how
   * many writes are still waiting so a screen can name them (ADR-0079).
   * `discardPending` is the owner's explicit *lose them* — the library is gone
   * and those rows can never be sent anywhere (ADR-0079).
   */
  reset(options?: LeaveServerOptions): Promise<ResetReport>
}

/** What leaving a server did, and what it left behind when it refused. */
export type ResetReport = {
  outcome: ResetOutcome
  /** The writes still queued, so the destructive choice can name a count. */
  pending: number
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
  const { api, signOut, baseUrl, storedAddress } = useSession()

  const network = useNetworkState()
  /* `isConnected` is about the network this phone is on; `isInternetReachable`
   * wants a validated upstream, which a library on the same LAN never has, so
   * it says nothing about whether the server answers (ADR-0073). */
  const online = network.isConnected !== false

  const dbRef = useRef<SQLiteDatabase | null>(null)
  const apiRef = useRef(api)
  apiRef.current = api
  /* the address a pass may talk to: the validated one, which is what the API
   * client was built from. The origin comparison is made against the address
   * the phone stores, which also exists when it cannot be validated */
  const baseUrlRef = useRef(baseUrl)
  baseUrlRef.current = baseUrl
  /* the address the phone stores, valid or not: this is what an unclaimed
   * store is claimed with, because a store that predates the origin still
   * belongs to the server its address names — even when this build cannot
   * validate it (ADR-0079) */
  const storedAddressRef = useRef(storedAddress)
  storedAddressRef.current = storedAddress
  /* the store's origin, as `meta` holds it, so a flush or a reset can ask
   * whether the rows it is about to send belong to this address at all */
  const originRef = useRef<string | null>(null)
  /* the stored address whose origin has already been settled **successfully**,
   * so the reconciliation runs once per address rather than on every render. A
   * pass that failed leaves it unset: the next flush retries the claim instead
   * of every queue stalling for the life of the process (ADR-0079) */
  const reconciledRef = useRef<string | null>(null)
  /* one flush at a time: the foreground event, the retry timer and a manual
   * flush all reach for it, and a second pass would replay the entries the
   * first one is still sending */
  const flushRef = useRef<Promise<FlushAllResult | null> | null>(null)
  /* Local writes still running: `reset` waits for them, because a row that
   * lands after the store is emptied belongs to the library being left. Each
   * one is tagged with the generation it started under, so the drain takes
   * exactly those and not a write that begins once the epoch already moved. */
  const writesRef = useRef<Set<TrackedWrite>>(new Set())

  /* Holds a write for `reset` to wait on, for the whole of it and not only for
   * one check inside it. */
  const tracked = useCallback(async <T,>(work: () => Promise<T>): Promise<T> => {
    const running = work()
    const write: TrackedWrite = { generation: generationRef.current, running }
    writesRef.current.add(write)
    try {
      return await running
    } finally {
      writesRef.current.delete(write)
    }
  }, [])
  /* moved by `reset`: an answer from the server being left is dropped instead
   * of written over the store the new one owns */
  const generationRef = useRef(0)
  /* annotation ids a pass stored after a list read had already been asked */
  const syncedRef = useRef<SyncedIds>(new Map())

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
      const counts = await store.countQueues(db)
      const unsent = await store.listUnsentAnnotationIds(db)
      const positionMap = await store.listPositions(db)
      const catalogueList = await store.listCatalogue(db)
      const storeOrigin = await store.getStoreOrigin(db)
      const bookIds = await store.listAnnotationBookIds(db)
      const grouped = new Map<number, ReaderAnnotation[]>()
      for (const bookId of bookIds) {
        grouped.set(bookId, await store.visibleAnnotations(db, bookId))
      }

      setReady(true)
      originRef.current = storeOrigin
      setSaved(new Set(savedBooks.map((book) => book.bookId)))
      /* a queued create and a row the library refused are both "not in the
       * library yet"; only the second has no queue entry left to say so */
      setPending(new Set(unsent))
      /* what the queue will still try to send: a refused row is not waiting,
       * it is reported by the pass that was refused */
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

  /**
   * The origin the store records, claimed for the address the phone stores
   * when it records none. Called by the flush (so a claim that failed at boot
   * is retried by the next pass), by `origin()` and by `reset()`. A store that
   * records an origin is never claimed again: there is nothing to claim.
   */
  const ensureOrigin = useCallback(async (): Promise<string | null> => {
    const db = await requireDb()
    const stored = await store.getStoreOrigin(db)
    originRef.current = stored
    if (stored !== null) return stored
    const current = storedAddressRef.current
    if (current === null) return null
    await store.putStoreOrigin(db, current)
    originRef.current = current
    return current
  }, [requireDb])

  const flush = useCallback(async (): Promise<FlushAllResult | null> => {
    const running = flushRef.current
    if (running !== null) return running
    const db = dbRef.current
    const client = apiRef.current
    if (db === null || client === null) return null
    /* A store that does not know its server, or that belongs to another one,
     * has no business posting its rows: a book id that meant one book there
     * means another here, and the answer would land on the wrong book. An
     * unclaimed store is claimed first, and retried here rather than trusted
     * from boot — one failed claim must not silence every later pass — and
     * only then is the queue replayed (ADR-0079). */
    let storeOrigin = originRef.current
    if (storeOrigin === null) {
      try {
        storeOrigin = await ensureOrigin()
      } catch {
        /* the store could not be read: the queues keep their entries */
        return null
      }
    }
    if (storeOrigin === null || storeOrigin !== baseUrlRef.current) return null
    const generation = generationRef.current

    const pass = (async (): Promise<FlushAllResult | null> => {
      try {
        const result = await flushAllQueues(store, db, client, {
          generation,
          currentGeneration: () => generationRef.current,
        })
        let synced = syncedRef.current
        for (const entry of result.annotations.stored) {
          synced = rememberSyncedIds(synced, entry.bookId, [entry.id])
        }
        syncedRef.current = synced
        return result
      } catch {
        /* the queues keep their entries, and the next trigger retries them */
        return null
      } finally {
        try {
          await loadState(db)
        } catch {
          /* the next refresh reads the store again */
        }
      }
    })()

    flushRef.current = pass
    try {
      return await pass
    } finally {
      if (flushRef.current === pass) flushRef.current = null
    }
  }, [ensureOrigin, loadState])

  const refresh = useCallback(async () => {
    await loadState()
  }, [loadState])

  const origin = useCallback(async (): Promise<string | null> => {
    return ensureOrigin()
  }, [ensureOrigin])

  /* Only "change server" calls this, and it does so while the old address is
     still reachable: the rows, the bytes and the queues all belong to the
     server that minted them, so they are sent before they are dropped. A
     queued write the pass could not send refuses the change instead of
     emptying the only copy of it — unless the owner has confirmed they are
     lost, because the library itself is gone (ADR-0079). */
  const reset = useCallback(async (options: LeaveServerOptions = {}): Promise<ResetReport> => {
    const db = await requireDb()
    /* an unclaimed store is claimed by the address it is being left for, so
     * the flush inside the gate can post rows that belong to somebody */
    await ensureOrigin()
    const queued = async (): Promise<number> => {
      const counts = await store.countQueues(db)
      return counts.creates + counts.deletes + counts.progress
    }
    const outcome = await leaveServer(
      {
        pending: queued,
        flush: async () => {
          const result = await flush()
          return result === null ? null : { pending: result.pending }
        },
        reset: () =>
          resetStore({
            bumpGeneration: () => {
              generationRef.current += 1
              return generationRef.current
            },
            writes: () => writesRef.current,
            flush: () => flushRef.current,
            clear: () => store.clearStore(db),
            deleteFiles: () => store.deleteStoredFiles(),
          }),
      },
      options,
    )
    /* the refusal names what it could not send, so the screen can offer the
     * count in the destructive choice instead of a vague "some changes" */
    if (outcome === 'refused') return { outcome, pending: await queued() }

    reconciledRef.current = null
    syncedRef.current = new Map()
    originRef.current = null
    setSaved(new Set<number>())
    setPending(new Set<string>())
    setPendingCount(0)
    setPositions(new Map<number, ReadingProgress>())
    setAnnotationRows(new Map<number, ReaderAnnotation[]>())
    setCatalogueRows([])
    return { outcome, pending: 0 }
  }, [ensureOrigin, flush, requireDb])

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
        if (apiRef.current !== null) void flush()
      } catch {
        /* `ready` stays false and the screens keep their offline actions off */
      }
    })()
    return () => {
      active = false
    }
  }, [flush, loadState, requireDb])

  /* The store's rows remember the server that minted them (ADR-0079). The
   * first address the phone stores claims an unclaimed store; the same address
   * replays its queue; a different one is another library — its book ids mean
   * other books, so those rows are left behind, never replayed into it. The
   * Change-server screens decide this while the old address is still
   * reachable; this is the backstop for a switch made outside them (a restored
   * keystore, a store from a build before the origin existed). */
  useEffect(() => {
    if (!ready || storedAddress === null) return
    if (reconciledRef.current === storedAddress) return

    void (async () => {
      try {
        const db = await requireDb()
        const outcome = await reconcileStore(storedAddress, {
          readOrigin: () => store.getStoreOrigin(db),
          clear: async () => {
            /* the address this store belonged to is not the one the phone
             * holds: nothing here can be sent, and sending it to the new
             * address would write one library's rows under another's ids */
            await store.clearStore(db)
            await store.deleteStoredFiles()
            syncedRef.current = new Map()
          },
          putOrigin: (claimed) => store.putStoreOrigin(db, claimed),
          reload: () => loadState(db).then(() => undefined),
        })
        if (outcome === 'failed') return
        originRef.current = storedAddress
        /* remembered only now that the store answered: a claim that could not
         * write has to stay claimable, and the next flush retries it */
        reconciledRef.current = storedAddress
        if (apiRef.current !== null) void flush()
      } catch {
        /* the store could not be opened: the queues stay where they are and
         * nothing is sent, which is the only safe answer to "whose are these?"
         * — and `reconciledRef` stays unset, so the next pass tries again */
      }
    })()
  }, [flush, loadState, ready, requireDb, storedAddress])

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
   * the network — has no event to wait for, so it is retried on a timer. The
   * timer asks the queue, not the platform: a library on a LAN with no
   * upstream is exactly the case the internet check gets wrong (ADR-0073). */
  useEffect(() => {
    if (pendingCount === 0) return
    const timer = setInterval(() => void flush(), RETRY_MS)
    return () => clearInterval(timer)
  }, [pendingCount, flush])

  /* The body of `save`, apart from the tracking the provider does around it. */
  const saveBook = useCallback(
    async (book: BookDetail) => {
      const client = apiRef.current
      if (client === null) throw new Error('save needs a signed-in session')
      const db = await requireDb()
      const generation = generationRef.current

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
      /* The address may have changed under the download, which empties the
       * store and deletes these files: a row here would promise a book this
       * phone no longer has, for a library it is leaving (ADR-0073). */
      if (!isSameStoreGeneration(generation, generationRef.current)) {
        await store.deleteFileQuietly(downloaded.uri)
        return
      }
      await store.putSavedBook(db, {
        bookId: book.id,
        savedAt: Date.now(),
        path: downloaded.uri,
        size: downloaded.size > 0 ? downloaded.size : book.size,
      })
      if (!(await store.pathExists(downloaded.uri))) {
        /* the reset landed inside that write and deleted the file under it:
         * the row goes back out, so nothing promises bytes this phone lost */
        await store.deleteSavedBook(db, book.id)
        return
      }
      await store.upsertCatalogueBooks(db, [book])

      /* Reading this book offline includes the highlights it already has:
       * read the list now, while the library is reachable, best effort — a
       * list that cannot be read must not fail a save that already landed. */
      try {
        const requestedAt = Date.now()
        const rows = await client.listAnnotations(book.id)
        const { keep, rest } = takeSyncedIds(syncedRef.current, book.id)
        await store.replaceAnnotations(db, book.id, rows, requestedAt, keep)
        syncedRef.current = rest
      } catch {
        /* the bytes are saved; an offline open lists what it last read */
      }

      await loadState(db)
    },
    [loadState, requireDb, signOut],
  )

  /* Tracked for the whole write so `reset` waits for it instead of racing it:
   * its generation check alone only says the address had not changed when the
   * check ran (ADR-0073). */
  const save = useCallback(
    async (book: BookDetail) => tracked(() => saveBook(book)),
    [saveBook, tracked],
  )

  const remove = useCallback(
    async (bookId: number) =>
      tracked(async () => {
        const db = await requireDb()
        const savedBook = await store.getSavedBook(db, bookId)
        if (savedBook !== null) {
          /* the file goes first: if it cannot, the row stays so a retry can */
          await store.deleteFile(savedBook.path)
          await store.deleteSavedBook(db, bookId)
        }
        /* position, annotations and the catalogue copy stay on purpose */
        await loadState(db)
      }),
    [loadState, requireDb, tracked],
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
    ): Promise<ReadingProgress | null> =>
      tracked(async () => {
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
      }),
    [loadState, requireDb, tracked],
  )

  const annotations = useCallback(
    (bookId: number): ReaderAnnotation[] => annotationRows.get(bookId) ?? [],
    [annotationRows],
  )

  const catalogue = useCallback((): BookSummary[] => catalogueRows, [catalogueRows])

  const rememberCatalogue = useCallback(
    async (books: BookSummary[], walkedIds?: readonly number[]) =>
      tracked(async () => {
        const db = await requireDb()
        await store.upsertCatalogueBooks(
          db,
          books,
          walkedIds === undefined ? undefined : new Set(walkedIds),
        )
        setCatalogueRows(await store.listCatalogue(db))
      }),
    [requireDb, tracked],
  )

  const saveProgress = useCallback(
    async (bookId: number, progress: SaveProgressRequest) =>
      tracked(async () => {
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
            /* the chapter's resource, carried from the capture so the stored
             * row keeps the chapter it names (ADR-0087) */
            ...(normalized.href ? { href: normalized.href } : {}),
            /* and the place inside it, so a resume this device performs after
             * a restart is the page and not the chapter's start (ADR-0089) */
            ...(normalized.chapterFraction !== undefined
              ? { chapterFraction: normalized.chapterFraction }
              : {}),
            updatedAt: capture,
          },
          capture,
        )
        await loadState(db)
        if (apiRef.current !== null) void flush()
      }),
    [flush, loadState, requireDb, tracked],
  )

  const rememberAnnotations = useCallback(
    async (bookId: number, rows: ReaderAnnotation[], keepCreatedAfter?: number) =>
      tracked(async () => {
        const db = await requireDb()
        /* an id this phone flushed after the request left is not in the answer:
         * keeping it is the difference between a highlight and a gap until the
         * next read (ADR-0073) */
        const { keep, rest } = takeSyncedIds(syncedRef.current, bookId)
        await store.replaceAnnotations(db, bookId, rows, keepCreatedAfter, keep)
        syncedRef.current = rest
        await refreshBookAnnotations(bookId)
      }),
    [refreshBookAnnotations, requireDb, tracked],
  )

  const createAnnotation = useCallback(
    async (bookId: number, draft: CreateAnnotationRequest): Promise<ReaderAnnotation> =>
      tracked(async () => {
        const db = await requireDb()
        const id = draft.id ?? mintId()
        const createdAt = draft.createdAt ?? Date.now()
        const annotation = optimisticAnnotation(bookId, draft, id, createdAt)

        /* the row and the queue entry are one write: a kill between them would
         * leave a highlight that is never sent (ADR-0073) */
        await store.commitAnnotationCreate(db, {
          id,
          bookId,
          annotation,
          capture: createdAt,
          live: false,
        })
        await loadState(db)
        if (apiRef.current !== null) void flush()
        return annotation
      }),
    [flush, loadState, requireDb, tracked],
  )

  const updateAnnotation = useCallback(
    async (
      bookId: number,
      annotationId: string,
      patch: UpdateAnnotationRequest,
    ): Promise<{ annotation: ReaderAnnotation; applied: boolean }> =>
      tracked(async () => {
        const db = await requireDb()

        /* a create still waiting carries the patch instead of a second call */
        const queued = await store.getQueuedCreate(db, annotationId)
        if (queued !== null && queued.bookId === bookId) {
          /* the edit's capture is the phone's clock, the same one a create
             carries: a queued row with no stamp cannot be ordered against the
             library's, so a newer device would lose to it (ADR-0078) */
          const stamped = patch.updatedAt === undefined ? { ...patch, updatedAt: Date.now() } : patch
          const patched = applyAnnotationPatch(queued.annotation, stamped)
          await store.commitAnnotationEdit(db, patched)
          await refreshBookAnnotations(bookId)
          /* the queue owns the row until it lands, so this is not a write the
           * library refused — it is one it has not been told about yet */
          return { annotation: patched, applied: true }
        }

        const client = apiRef.current
        if (client === null) throw new Error('updateAnnotation needs a signed-in session')
        const result = await client.updateAnnotation(bookId, annotationId, patch)
        await store.putAnnotation(db, result.annotation, false)
        await refreshBookAnnotations(bookId)
        /* a refused patch stores the stored row: the phone adopts what the
         * library keeps instead of showing text that never landed */
        return result
      }),
    [refreshBookAnnotations, requireDb, tracked],
  )

  const deleteAnnotation = useCallback(
    async (bookId: number, annotationId: string, deletedAt: number) =>
      tracked(async () => {
        const db = await requireDb()
        /* the tombstone is queued and the row dropped in one write, the queue
         * entry first: a kill leaves the library still to be told, not the row
         * gone with nothing to say it (ADR-0073) */
        await store.commitAnnotationDelete(db, { bookId, id: annotationId, deletedAt })
        await loadState(db)
        /* the queue is the call: the flush sends the tombstone when it can */
        if (apiRef.current !== null) void flush()
      }),
    [flush, loadState, requireDb, tracked],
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
      origin,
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
      origin,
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
