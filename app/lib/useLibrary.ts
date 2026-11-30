import { useCallback, useEffect, useRef, useState } from 'react'
import {
  FINISHED_FRACTION,
  GENRES,
  genreLabel,
  type BookFormat,
  type BookSummary,
  type Genre,
} from '../../shared/books.ts'
import { foldForSearch } from '../../shared/search.ts'
import { ApiError, libraryErrorMessage, listBooks } from './api.ts'
import {
  forgetCatalogueBook,
  mergeCatalogue,
  recallCatalogue,
  updateCatalogueBook,
  type SnapshotBook,
} from './offlineStore.ts'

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

/** The rail's rule, applied to a snapshot: the server applies the same one. */
function railOf(books: SnapshotBook[]): SnapshotBook[] {
  return books
    .filter((book) => book.progress !== null && book.progress < FINISHED_FRACTION)
    .sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0))
    .slice(0, RAIL_SIZE)
}

/**
 * The fields and the folding the server's `q` searches, over one book. It is the
 * client's copy of that rule, kept for the two places a request cannot answer:
 * the snapshot a cold offline boot shows, and the books saved on this device.
 * The hyphen spelling is part of it: the server reads `Body-Mind-Spirit` for
 * "body mind", so the copy must not be stricter than the query (ADR-0039).
 */
function searchableText(book: SnapshotBook): string {
  const spellings = (value: string) => [value, value.replaceAll('-', ' ')]

  return foldForSearch(
    [
      book.title,
      ...book.authors,
      ...book.subjects.flatMap(spellings),
      ...(book.genres ?? []).flatMap((name) => [...spellings(name), genreLabel(name)]),
    ].join(' '),
  )
}

/** Exactly the set `GET /api/books` would answer for this query, over one book. */
export function matchesQuery(book: SnapshotBook, query: LibraryQuery): boolean {
  if (query.format && book.format !== query.format) return false
  if (query.genre && !(book.genres ?? []).includes(query.genre)) return false
  if (query.needsReview === true && !book.needsReview) return false
  if (query.needsReview === false && book.needsReview) return false

  const needle = foldForSearch(query.q)
  return !needle || searchableText(book).includes(needle)
}

/** One book written where it sits, in a list the caller already holds. */
function patchBook(list: SnapshotBook[], book: SnapshotBook): SnapshotBook[] {
  return list.map((item) => (item.id === book.id ? book : item))
}

/**
 * Drop the genres whose last carrier a local mutation removed. The facet list
 * came from the server and this device cannot ask again without a load, so the
 * change trims what it knows it emptied instead of leaving a chip that opens an
 * empty shelf; the next load answers with the library's own set again.
 */
function trimFacets(facets: Genre[], emptied: SnapshotBook, remaining: SnapshotBook[]): Genre[] {
  const dropped = new Set(
    (emptied.genres ?? []).filter(
      (name) => !remaining.some((book) => book.genres?.includes(name)),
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
 * snapshot is every page this device has seen, merged by book id: a cold start
 * with no network still shows a shelf, and `stale` carries the timestamp of
 * that copy (ADR-0031, ADR-0039).
 */
export function useLibrary({
  query,
  onUnauthorized,
}: {
  query: LibraryQuery
  onUnauthorized: () => void
}) {
  /* the list may come from a snapshot written before genres existed, so a book's
     `genres` is optional for as long as it lives on this screen */
  const [books, setBooks] = useState<SnapshotBook[] | null>(null)
  const [rail, setRail] = useState<SnapshotBook[]>([])
  const [total, setTotal] = useState(0)
  const [totalBytes, setTotalBytes] = useState(0)
  const [facets, setFacets] = useState<Genre[]>([])
  /** Where the loaded pages end; `null` when the last one is the last. */
  const [cursor, setCursor] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [moreError, setMoreError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  /** Capture time of the snapshot on screen; `null` while the list is live. */
  const [stale, setStale] = useState<number | null>(null)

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
      /* the page is one query; the copy on this device is every page it has
         seen, so a search adds to it and a chip cannot cost the shelf */
      mergeCatalogue([...page.books, ...reading.books])
      setStale(null)
    } catch (failure) {
      if (id !== requestId.current) return

      if (failure instanceof ApiError && failure.status === 401) {
        unauthorized.current()
        return
      }

      /* the network is gone, not the library: show what the device kept */
      const snapshot =
        failure instanceof ApiError && failure.code === 'network_error' ? recallCatalogue() : null

      if (snapshot) {
        setBooks(snapshot.books)
        setRail(railOf(snapshot.books))
        setTotal(snapshot.books.length)
        setTotalBytes(snapshot.books.reduce((sum, book) => sum + book.size, 0))
        setFacets(GENRES.filter((name) => snapshot.books.some((book) => book.genres?.includes(name))))
        setCursor(null)
        setStale(snapshot.savedAt)
      } else {
        setError(libraryErrorMessage(failure))
      }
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
      mergeCatalogue(page.books)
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
   * An edit is written where the book sits in the snapshot: the shelf holds one
   * page, and replacing the stored catalogue with it would keep the edit and
   * lose the library. The rail is patched the same way, because a card on it is
   * the same book and must not wait for a full load to show a new title.
   */
  const add = useCallback(
    (book: BookSummary, { duplicate = false }: { duplicate?: boolean } = {}) => {
      /* the query on screen is a set the server chose: a book it excludes is not
         on this shelf, so it is not in the count either */
      if (matchesQuery(book, latest.current)) {
        setBooks((current) => [book, ...(current ?? []).filter((item) => item.id !== book.id)])
        /* a duplicate import wrote no row: it was already counted */
        if (!duplicate) {
          setTotal((current) => current + 1)
          setTotalBytes((current) => current + book.size)
        }
      }

      setRail((current) => patchBook(current, book))
      updateCatalogueBook(book)
    },
    [],
  )

  const replace = useCallback(
    (book: BookSummary) => {
      const previous = books?.find((item) => item.id === book.id) ?? null
      const next = patchBook(books ?? [], book)

      setBooks((current) => patchBook(current ?? [], book))
      setRail((current) => patchBook(current, book))
      if (previous) setFacets((current) => trimFacets(current, previous, next))
      updateCatalogueBook(book)
    },
    [books],
  )

  const remove = useCallback(
    (id: number) => {
      const gone = books?.find((item) => item.id === id) ?? null
      const remaining = (books ?? []).filter((item) => item.id !== id)

      setBooks((current) => (current ?? []).filter((item) => item.id !== id))
      setRail((current) => current.filter((item) => item.id !== id))
      if (gone) setFacets((current) => trimFacets(current, gone, remaining))
      forgetCatalogueBook(id)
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
    stale,
    reload,
    loadMore,
    add,
    replace,
    remove,
  }
}
