import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { BookDetail, BookSummary } from '../../shared/books.ts'
import type { ReaderAnnotation } from '../../shared/reader.ts'
import { useToast } from '../../src/components/ToastProvider'
import { ApiError, downloadBookFile, getBook, libraryErrorMessage } from './api.ts'
import {
  ANNOTATION_QUEUE_KEY,
  deleteOfflineBook,
  flushOfflineAnnotations,
  flushOfflineProgress,
  forgetQueuedAnnotation,
  listOfflineBooks,
  queueOfflineAnnotation,
  queuedAnnotationIds,
  updateCatalogueBook,
  warmPdfEngine,
  writeOfflineBook,
} from './offlineStore.ts'
import { useSession } from './session'

type Saving = { id: number; fraction: number }

type OfflineContextValue = {
  /** `navigator.onLine`, kept current by the browser's own events. */
  online: boolean
  /** Ids with bytes on this device. */
  saved: Set<number>
  /**
   * The books whose bytes are on this device, with the detail they were saved
   * with. The shelf draws its Offline chip from this and not from the loaded
   * page: a saved book older than the page on screen is still readable here.
   */
  savedBooks: BookDetail[]
  /** The download in progress, with its fraction; one at a time. */
  saving: Saving | null
  /** False when the browser refuses IndexedDB (private windows, sandboxes). */
  available: boolean
  /** Annotation ids waiting for the API, so the drawer can say so. */
  pending: Set<string>
  save: (book: Pick<BookSummary, 'id' | 'title' | 'format'>) => Promise<void>
  remove: (id: number) => Promise<void>
  /**
   * Keep a create the API would not take; it goes out on the next `online`.
   * False means the device had no room, so nothing was kept.
   */
  queueAnnotation: (annotation: ReaderAnnotation) => boolean
  /** Drop a queued create: the server has it, or the reader deleted it. */
  forgetAnnotation: (id: string) => void
}

const OfflineContext = createContext<OfflineContextValue | null>(null)

/** How long a queued write waits before trying again while the app is online. */
const RETRY_MS = 30_000

function saveErrorMessage(failure: unknown): string {
  if (failure instanceof ApiError) return libraryErrorMessage(failure)
  return 'The book could not be stored on this device. There may not be enough space.'
}

/**
 * Explicit, per-book offline (ADR-0012, ADR-0031): the shell boots without a
 * network and a book is there only because the owner saved it. The provider
 * also owns the queued writes — reading positions and annotations — because
 * coming back online is the only moment they can go out.
 */
export function OfflineProvider({ children }: { children: ReactNode }) {
  const { user, signOut } = useSession()
  const { toast } = useToast()

  const [online, setOnline] = useState(() => navigator.onLine)
  /* the detail each saved book had when it was saved: the device's own shelf */
  const [savedBooks, setSavedBooks] = useState<BookDetail[]>([])
  const saved = useMemo(() => new Set(savedBooks.map((book) => book.id)), [savedBooks])
  const [saving, setSaving] = useState<Saving | null>(null)
  const [available, setAvailable] = useState(true)
  const [pending, setPending] = useState<Set<string>>(() => new Set())

  const savingRef = useRef<Saving | null>(null)
  savingRef.current = saving
  const signOutRef = useRef(signOut)
  signOutRef.current = signOut
  /* one flush at a time: the `user` effect, the `online` event and the retry
   * timer all reach for it, and a second pass would only repeat the toasts */
  const flushing = useRef(false)

  const refresh = useCallback(async () => {
    try {
      const books = await listOfflineBooks()
      setSavedBooks(books.map((book) => book.book))
      setAvailable(true)
    } catch {
      setAvailable(false)
    }
  }, [])

  /** The ids waiting for the API, re-read rather than trusted. */
  const refreshPending = useCallback(() => {
    setPending((current) => {
      const next = queuedAnnotationIds()
      /* the same ids in the same order are not a change worth a render, and a
       * new `Set` every time would restart the retry timer below */
      if (next.size === current.size && [...next].every((id) => current.has(id))) return current
      return next
    })
  }, [])

  useEffect(() => {
    void refresh()
    refreshPending()
  }, [refresh, refreshPending])

  /** Queued positions and annotations go out as soon as an authenticated
   * network exists. Each queue keeps its own entries when it cannot be sent. */
  const flush = useCallback(async () => {
    if (flushing.current) return
    flushing.current = true

    try {
      const positions = await flushOfflineProgress()
      if (positions.unauthorized) {
        signOutRef.current()
        return
      }
      if (positions.sent > 0 && user) {
        toast({ message: 'Reading positions saved to the library', tone: 'success' })
      }

      const annotations = await flushOfflineAnnotations()
      if (annotations.unauthorized) {
        signOutRef.current()
        return
      }
      if (annotations.sent > 0 && user) {
        toast({ message: 'Annotations saved to the library', tone: 'success' })
      }
      if (annotations.dropped.length > 0) {
        /* the server will never take them, and the queue was their only copy */
        toast({
          message:
            annotations.dropped.length === 1
              ? 'The library refused an annotation saved on this device, so it was removed.'
              : `The library refused ${annotations.dropped.length} annotations saved on this device, so they were removed.`,
          tone: 'danger',
        })
      }
    } catch {
      /* the queues keep their entries and the next attempt retries */
    } finally {
      refreshPending()
      flushing.current = false
    }
  }, [refreshPending, toast, user])

  useEffect(() => {
    if (user) void flush()
  }, [user, flush])

  /* A write queued while the app stayed online — the server was down, not the
   * network — has no event to wait for, so it is retried on a timer. An
   * interval, not a timeout: a failed attempt changes nothing, and a timer
   * that is not re-armed would leave the queue waiting for the next reload. */
  useEffect(() => {
    if (!online || pending.size === 0) return
    const timer = window.setInterval(() => void flush(), RETRY_MS)
    return () => window.clearInterval(timer)
  }, [online, pending, flush])

  /* another tab shares this queue: a flush or a delete there is a badge here */
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === ANNOTATION_QUEUE_KEY) refreshPending()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [refreshPending])

  useEffect(() => {
    const onOnline = () => {
      setOnline(true)
      void flush()
    }
    const onOffline = () => setOnline(false)

    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [flush])

  const save = useCallback(
    async (book: Pick<BookSummary, 'id' | 'title' | 'format'>) => {
      if (savingRef.current) return
      setSaving({ id: book.id, fraction: 0 })

      try {
        const detail = await getBook(book.id)
        const file = await downloadBookFile(book.id, {
          onProgress: (fraction) => setSaving({ id: book.id, fraction }),
        })

        await writeOfflineBook(
          {
            book: detail,
            name: file.name,
            mime: file.type || 'application/octet-stream',
            savedAt: Date.now(),
          },
          file,
        )

        setSavedBooks((current) => [detail, ...current.filter((item) => item.id !== detail.id)])
        /* the bytes are here, so the book has to be findable here: the catalogue
           copy is what a cold offline boot draws the shelf from (ADR-0031,
           ADR-0039) */
        updateCatalogueBook(detail)
        /* a PDF needs pdf.js itself on the device, and the first offline open
           is the one that cannot fetch it (ADR-0036) */
        if (book.format === 'pdf') warmPdfEngine()
        toast({ message: `Saved "${book.title}" on this device`, tone: 'success' })
      } catch (failure) {
        if (failure instanceof ApiError && failure.status === 401) {
          signOutRef.current()
          return
        }
        toast({ message: saveErrorMessage(failure), tone: 'danger' })
      } finally {
        setSaving(null)
      }
    },
    [toast],
  )

  const remove = useCallback(
    async (id: number) => {
      try {
        await deleteOfflineBook(id)
        setSavedBooks((current) => current.filter((item) => item.id !== id))
        toast({ message: 'The offline copy is gone. The book stays on the server.', tone: 'info' })
      } catch {
        toast({ message: 'The offline copy could not be removed.', tone: 'danger' })
      }
    },
    [toast],
  )

  const queueAnnotation = useCallback(
    (annotation: ReaderAnnotation): boolean => {
      const kept = queueOfflineAnnotation(annotation)
      refreshPending()
      return kept
    },
    [refreshPending],
  )

  const forgetAnnotation = useCallback(
    (id: string) => {
      forgetQueuedAnnotation(id)
      refreshPending()
    },
    [refreshPending],
  )

  const value = useMemo<OfflineContextValue>(
    () => ({
      online,
      saved,
      savedBooks,
      saving,
      available,
      pending,
      save,
      remove,
      queueAnnotation,
      forgetAnnotation,
    }),
    [online, saved, savedBooks, saving, available, pending, save, remove, queueAnnotation, forgetAnnotation],
  )

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>
}

export function useOffline(): OfflineContextValue {
  const context = useContext(OfflineContext)
  if (!context) throw new Error('useOffline must be used inside <OfflineProvider>')
  return context
}
