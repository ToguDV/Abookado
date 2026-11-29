import { useCallback, useEffect, useRef, useState } from 'react'
import type { BookSummary } from '../../shared/books.ts'
import { ApiError, libraryErrorMessage, listBooks } from './api.ts'

/**
 * The catalogue as the screen sees it: one list, replaced on reload, patched
 * locally after an edit so the grid does not flash back to skeletons.
 */
export function useLibrary({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [books, setBooks] = useState<BookSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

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
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        unauthorized.current()
        return
      }
      setError(libraryErrorMessage(failure))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const add = useCallback((book: BookSummary) => {
    setBooks((current) => [book, ...(current ?? []).filter((item) => item.id !== book.id)])
  }, [])

  const replace = useCallback((book: BookSummary) => {
    setBooks((current) => (current ?? []).map((item) => (item.id === book.id ? book : item)))
  }, [])

  const remove = useCallback((id: number) => {
    setBooks((current) => (current ?? []).filter((item) => item.id !== id))
  }, [])

  return { books, loading, error, reload: load, add, replace, remove }
}
