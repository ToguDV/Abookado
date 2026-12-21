import { useCallback, useEffect, useRef, useState } from 'react'
import {
  type BookFormat,
  type BookSummary,
  type Genre,
} from '../../shared/books.ts'
import { foldForSearch } from '../../shared/search.ts'
import { ApiError, libraryErrorMessage, listBooks } from './api.ts'

/** One page of the shelf: enough to fill a window without asking for the library. */
const PAGE_SIZE = 60

/** The rail is a shortcut, not a list: six books is what fits on one plank. */
const RAIL_SIZE = 6

/** A keystroke is not a query yet; the shelf should not request one per character. */
const SEARCH_DEBOUNCE = 250

/**
 * What the shelf asks the server for. The chips and the search box decide this,
 * and every field narrows the same query the count above the shelf uses, so
 * the two can never disagree (ADR-0039).
 */
export type LibraryQuery = {
  q: string
  format?: BookFormat
  genre?: Genre
  needsReview?: boolean
}

/**
 * The fields and the folding the server's `q` searches, over one book. It is the
 * client's copy of that rule, kept for `add`, which must decide locally whether
 * a freshly imported book belongs on the shelf the server is showing.
 * The server keeps title, authors and tags in separate columns joined with
 * newlines (`book_search`), so a typed phrase cannot cross a field boundary; the
 * copy must not be looser than that. The hyphen spelling is part of it: the
 * server reads `Body-Mind-Spirit` for "body mind" (ADR-0039, ADR-0046).
 */
function searchableColumns(book: BookSummary): string[] {
  const tags = [...book.subjects, ...(book.genres ?? [])]

  return [
    foldForSearch(book.title),
    book.authors.map(foldForSearch).join('\n'),
    tags.map(foldForSearch).join('\n'),
    tags.map((tag) => foldForSearch(tag).replaceAll('-', ' ')).join('\n'),
  ]
}

/** Exactly the set `GET /api/books` would answer for this query, over one book. */
export function matchesQuery(book: BookSummary, query: LibraryQuery): boolean {
  if (query.format && book.format !== query.format) return false
  if (query.genre && !(book.genres ?? []).includes(query.genre)) return false
  if (query.needsReview === true && !book.needsReview) return false
  if (query.needsReview === false && book.needsReview) return false

  const needle = foldForSearch(query.q)
  return !needle || searchableColumns(book).some((column) => column.includes(needle))
}

/** One book written where it sits, in a list the caller already holds. */
function patchBook(list: BookSummary[], book: BookSummary): BookSummary[] {
  return list.map((item) => (item.id === book.id ? book : item))
}

/**
 * Drop the genres whose last carrier a local mutation removed. The facet list
 * came from the server and this device cannot ask again without a load, so the
 * change trims what it knows it emptied instead of leaving a chip that opens an
 * empty shelf; the next load answers with the library's own set again.
 */
function trimFacets(facets: Genre[], emptied: BookSummary, remaining: BookSummary[]): Genre[] {
  const dropped = new Set(
    (emptied.genres ?? []).filter((name) =>
      !remaining.some((book) => (book.genres ?? []).includes(name)),
    ),
  )

  return dropped.size === 0 ? facets : facets.filter((name) => !dropped.has(name))
}

/**
 * The catalogue as the screen sees it: one page at a time, appended on demand,
 * patched locally after an edit so the grid does not flash back to skeletons.
 *
 * The server decides which books a page holds, so search and the chips are part
 * of the request instead of a filter over whatever happened to be loaded. The
 * client keeps no catalogue copy of its own: the desktop renderer is online,
 * and a page the server did not answer is an error, not a shelf (ADR-0039).
 */
export function useLibrary({
  query,
  onUnauthorized,
}: {
  query: LibraryQuery
  onUnauthorized: () => void
}) {
  const [books, setBooks] = useState<BookSummary[] | null>(null)
  const [rail, setRail] = useState<BookSummary[]>([])
  const [total, setTotal] = useState(0)
  const [totalBytes, setTotalBytes] = useState(0)
  const [facets, setFacets] = useState<Genre[]>([])
  /** Where the loaded pages end; `null` when the last one is the last. */
  const [cursor, setCursor] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [moreError, setMoreError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)

  const unauthorized = useRef(onUnauthorized)
  useEffect(() => {
    unauthorized.current = onUnauthorized
  }, [onUnauthorized])

  /* the query the last load used: a retry or a reconnection must not reset the
     chips the owner just pressed */
  const latest = useRef(query)
  useEffect(() => {
    latest.current = query
  }, [query])

  /* a slow answer for an abandoned query must never overwrite a newer one */
  const requestId = useRef(0)

  const load = useCallback(async (value: LibraryQuery) => {
    const id = ++requestId.current
    setLoading(true)
    setError(null)
    setMoreError(null)

    try {
      /* the rail is a second, tiny query: the shelf is paged, so the books the
         owner is still reading cannot be assumed to be on the loaded page */
      const [page, reading] = await Promise.all([
        listBooks({ ...value, limit: PAGE_SIZE }),
        listBooks({ sort: 'reading', limit: RAIL_SIZE }),
      ])
      if (id !== requestId.current) return

      setBooks(page.books)
      setRail(reading.books)
      setTotal(page.total)
      setTotalBytes(page.totalBytes)
      setFacets(page.genres)
      setCursor(page.nextCursor)
    } catch (failure) {
      if (id !== requestId.current) return

      if (failure instanceof ApiError && failure.status === 401) {
        unauthorized.current()
        return
      }

      /* a page the server did not answer is an error, not the shelf's
         previous page under the new filter label (ADR-0039) */
      setBooks(null)
      setRail([])
      setTotal(0)
      setTotalBytes(0)
      setFacets([])
      setCursor(null)
      setError(libraryErrorMessage(failure))
    } finally {
      if (id === requestId.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const handle = setTimeout(
      () => void load(query),
      query.q ? SEARCH_DEBOUNCE : 0,
    )
    return () => clearTimeout(handle)
  }, [load, query.q, query.format, query.genre, query.needsReview])

  /**
   * Append the next page. A load of page one bumps `requestId`, so a page that
   * belonged to the previous query is dropped instead of stitched onto the new
   * shelf.
   */
  const loadMore = useCallback(async () => {
    /* a page in flight belongs to the query it started with: appending it under
       a newer filter would stitch two different shelves together */
    if (!cursor || loading || loadingMore) return

    const id = requestId.current
    /* `load` bumps the counter when the debounce fires, up to 250 ms after the
       query changed: a click inside that window must not append a page of the
       search the owner just replaced */
    const asked = latest.current
    setLoadingMore(true)
    setMoreError(null)

    try {
      const page = await listBooks({ ...asked, cursor, limit: PAGE_SIZE })
      if (id !== requestId.current || asked !== latest.current) return

      setBooks((current) => {
        const seen = new Set((current ?? []).map((book) => book.id))
        return [...(current ?? []), ...page.books.filter((book) => !seen.has(book.id))]
      })
      setCursor(page.nextCursor)
      setTotal(page.total)
      setTotalBytes(page.totalBytes)
    } catch (failure) {
      if (id !== requestId.current) return

      if (failure instanceof ApiError && failure.status === 401) {
        unauthorized.current()
        return
      }

      setMoreError(libraryErrorMessage(failure))
    } finally {
      setLoadingMore(false)
    }
  }, [cursor, loading, loadingMore])

  const reload = useCallback(() => {
    void load(latest.current)
  }, [load])

  /*
   * An edit is patched where the book sits: the shelf holds one page, and the
   * rail is patched the same way, because a card on it is the same book and
   * must not wait for a full load to show a new title.
   */
  const add = useCallback(
    (book: BookSummary, { duplicate = false }: { duplicate?: boolean } = {}) => {
      if (duplicate) {
        /* a duplicate import wrote no row: it was already counted, and its
           place on the shelf is the one it had (ADR-0039) */
        setBooks((current) => (current ? patchBook(current, book) : current))
      } else if (matchesQuery(book, latest.current)) {
        /* the query on screen is a set the server chose: a book it excludes is
           not on this shelf, so it is not in the count either */
        setBooks((current) => [book, ...(current ?? []).filter((item) => item.id !== book.id)])
        setTotal((current) => current + 1)
        setTotalBytes((current) => current + book.size)
      }

      setRail((current) => patchBook(current, book))
    },
    [],
  )

  const replace = useCallback(
    (book: BookSummary) => {
      const previous = books?.find((item) => item.id === book.id) ?? null
      /* the rail holds the old row of a book that is not on the loaded shelf,
         so the query can still be re-applied across the edit */
      const prior = previous ?? rail.find((item) => item.id === book.id) ?? null
      const next = patchBook(books ?? [], book)
      const matched = matchesQuery(book, latest.current)
      const wasMatched = previous
        ? true
        : prior
          ? matchesQuery(prior, latest.current)
          : matched

      setBooks((current) => {
        const list = current ?? []
        if (!matched) return list.filter((item) => item.id !== book.id)
        if (list.some((item) => item.id === book.id)) return patchBook(list, book)
        return wasMatched ? list : [book, ...list]
      })

      if (matched !== wasMatched) {
        if (matched) {
          setTotal((current) => current + 1)
          setTotalBytes((current) => current + book.size)
        } else {
          setTotal((current) => Math.max(0, current - 1))
          setTotalBytes((current) => Math.max(0, current - (prior?.size ?? book.size)))
        }
      }

      setRail((current) => patchBook(current, book))
      if (previous) setFacets((current) => trimFacets(current, previous, next))
    },
    [books, rail],
  )

  const remove = useCallback(
    (id: number) => {
      const gone = books?.find((item) => item.id === id) ?? null
      const remaining = (books ?? []).filter((item) => item.id !== id)

      setBooks((current) => (current ?? []).filter((item) => item.id !== id))
      setRail((current) => current.filter((item) => item.id !== id))
      if (gone) setFacets((current) => trimFacets(current, gone, remaining))
      setTotal((current) => Math.max(0, current - 1))
      setTotalBytes((current) => Math.max(0, current - (gone?.size ?? 0)))
    },
    [books],
  )

  return {
    books,
    rail,
    total,
    totalBytes,
    /* every genre the library carries, plus anything a loaded book was just
       given: an edit must not wait for the next request to earn its chip */
    facets,
    cursor,
    loading,
    loadingMore,
    error,
    moreError,
    reload,
    loadMore,
    add,
    replace,
    remove,
  }
}
