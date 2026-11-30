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
import type { BookSummary } from '../../shared/books.ts'
import { useToast } from '../../src/components/ToastProvider'
import { ApiError, downloadBookFile, getBook, libraryErrorMessage } from './api.ts'
import {
  deleteOfflineBook,
  flushOfflineProgress,
  listOfflineBooks,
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
  /** The download in progress, with its fraction; one at a time. */
  saving: Saving | null
  /** False when the browser refuses IndexedDB (private windows, sandboxes). */
  available: boolean
  save: (book: BookSummary) => Promise<void>
  remove: (id: number) => Promise<void>
}

const OfflineContext = createContext<OfflineContextValue | null>(null)

function saveErrorMessage(failure: unknown): string {
  if (failure instanceof ApiError) return libraryErrorMessage(failure)
  return 'The book could not be stored on this device. There may not be enough space.'
}

/**
 * Explicit, per-book offline (ADR-0012, ADR-0031): the shell boots without a
 * network and a book is there only because the owner saved it. The provider
 * also owns the queued reading positions, because coming back online is the
 * only moment they can go out.
 */
export function OfflineProvider({ children }: { children: ReactNode }) {
  const { user, signOut } = useSession()
  const { toast } = useToast()

  const [online, setOnline] = useState(() => navigator.onLine)
  const [saved, setSaved] = useState<Set<number>>(() => new Set())
  const [saving, setSaving] = useState<Saving | null>(null)
  const [available, setAvailable] = useState(true)

  const savingRef = useRef<Saving | null>(null)
  savingRef.current = saving
  const signOutRef = useRef(signOut)
  signOutRef.current = signOut

  const refresh = useCallback(async () => {
    try {
      const books = await listOfflineBooks()
      setSaved(new Set(books.map((book) => book.book.id)))
      setAvailable(true)
    } catch {
      setAvailable(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  /** Queued positions go out as soon as an authenticated network exists. */
  const flush = useCallback(async () => {
    try {
      const { sent, unauthorized } = await flushOfflineProgress()
      if (unauthorized) {
        signOutRef.current()
        return
      }
      if (sent > 0 && user) {
        toast({ message: 'Reading positions saved to the library', tone: 'success' })
      }
    } catch {
      /* the queue keeps its entries and the next `online` retries */
    }
  }, [toast, user])

  useEffect(() => {
    if (user) void flush()
  }, [user, flush])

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
    async (book: BookSummary) => {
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

        setSaved((current) => new Set(current).add(book.id))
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
        setSaved((current) => {
          const next = new Set(current)
          next.delete(id)
          return next
        })
        toast({ message: 'The offline copy is gone. The book stays on the server.', tone: 'info' })
      } catch {
        toast({ message: 'The offline copy could not be removed.', tone: 'danger' })
      }
    },
    [toast],
  )

  const value = useMemo<OfflineContextValue>(
    () => ({ online, saved, saving, available, save, remove }),
    [online, saved, saving, available, save, remove],
  )

  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>
}

export function useOffline(): OfflineContextValue {
  const context = useContext(OfflineContext)
  if (!context) throw new Error('useOffline must be used inside <OfflineProvider>')
  return context
}
