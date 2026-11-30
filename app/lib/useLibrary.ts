import { useCallback, useEffect, useRef, useState } from 'react'
import type { BookSummary } from '../../shared/books.ts'
import { ApiError, libraryErrorMessage, listBooks } from './api.ts'
import { recallCatalogue, rememberCatalogue, type SnapshotBook } from './offlineStore.ts'

/**
 * The catalogue as the screen sees it: one list, replaced on reload, patched
 * locally after an edit so the grid does not flash back to skeletons.
 *
 * Every successful answer is also written to the device, so a cold start with
 * no network can still show the shelf. `stale` carries the timestamp of that
 * copy: the screen says so rather than pretending it is live (ADR-0031).
 */
export function useLibrary({ onUnauthorized }: { onUnauthorized: () => void }) {
  /* the list may come from a snapshot written before genres existed, so a book's
     `genres` is optional for as long as it lives on this screen */
  const [books, setBooks] = useState<SnapshotBook[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  /** Capture time of the snapshot on screen; `null` while the list is live. */
  const [stale, setStale] = useState<number | null>(null)

  const unauthorized = useRef(onUnauthorized)
  useEffect(() => {
    unauthorized.current = onUnauthorized
  }, [onUnauthorized])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)

    try {
      const response = await listBooks()
      setBooks(response.books)
      rememberCatalogue(response.books)
      setStale(null)
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        unauthorized.current()
        return
      }

      /* the network is gone, not the library: show what the device kept */
      const snapshot =
        failure instanceof ApiError && failure.code === 'network_error' ? recallCatalogue() : null

      if (snapshot) {
        setBooks(snapshot.books)
        setStale(snapshot.savedAt)
      } else {
        setError(libraryErrorMessage(failure))
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  /** Write through to the snapshot: an edit must survive the next offline boot. */
  const commit = useCallback((change: (current: SnapshotBook[]) => SnapshotBook[]) => {
    setBooks((current) => {
      const next = change(current ?? [])
      rememberCatalogue(next)
      return next
    })
  }, [])

  const add = useCallback(
    (book: BookSummary) => {
      commit((current) => [book, ...current.filter((item) => item.id !== book.id)])
    },
    [commit],
  )

  const replace = useCallback(
    (book: BookSummary) => {
      commit((current) => current.map((item) => (item.id === book.id ? book : item)))
    },
    [commit],
  )

  const remove = useCallback(
    (id: number) => {
      commit((current) => current.filter((item) => item.id !== id))
    },
    [commit],
  )

  return { books, loading, error, stale, reload: load, add, replace, remove }
}
