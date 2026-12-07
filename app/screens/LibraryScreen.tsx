import { LogOut, Plus, SearchX } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  GENRES,
  genreLabel,
  type BookDetail,
  type BookFormat,
  type BookSummary,
  type Genre,
  type UploadBookResponse,
} from '../../shared/books.ts'
import { Alert } from '../../src/components/Alert'
import { Button, IconButton } from '../../src/components/Button'
import { ConfirmDialog } from '../../src/components/ConfirmDialog'
import { EmptyState } from '../../src/components/EmptyState'
import { FilterChips } from '../../src/components/FilterChips'
import { SearchField } from '../../src/components/SearchField'
import { Shelf } from '../../src/components/Shelf'
import { Skeleton } from '../../src/components/Skeleton'
import { ThemeToggle } from '../../src/components/ThemeToggle'
import { useToast } from '../../src/components/ToastProvider'
import { Wordmark } from '../../src/components/Wordmark'
import {
  ApiError,
  coverSrcSet,
  coverUrl,
  deleteBook,
  libraryErrorMessage,
  uploadCover,
} from '../lib/api'
import { shelfBook } from '../lib/covers'
import { renderPdfCover } from '../lib/pdfCover'
import { formatBytes, formatDate } from '../lib/format'
import { useOffline } from '../lib/offline'
import type { SnapshotBook } from '../lib/offlineStore'
import { useSession } from '../lib/session'
import { useLibrary, matchesQuery, type LibraryQuery } from '../lib/useLibrary'
import { BookDrawer } from '../components/BookDrawer'
import { EditBookDialog } from '../components/EditBookDialog'
import { UploadDialog } from '../components/UploadDialog'

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'epub', label: 'EPUB' },
  { value: 'pdf', label: 'PDF' },
  { value: 'azw3', label: 'AZW3' },
  { value: 'offline', label: 'Offline' },
  { value: 'review', label: 'Unclassified' },
]

/** The shelf's shape while the first list arrives: two rows of unborn covers. */
function SkeletonShelf() {
  return (
    <div aria-hidden>
      {Array.from({ length: 2 }, (_, row) => (
        <div key={row}>
          <div className="flex items-end gap-3.5 overflow-hidden pt-4">
            {Array.from({ length: 24 }, (_, index) => (
              <Skeleton
                key={index}
                variant="cover"
                className="h-[160px] w-[107px] shrink-0"
              />
            ))}
          </div>
          <div>
            <div className="h-[2px] bg-plank-top shadow-shelf-top" />
            <div className="h-[9px] bg-plank shadow-shelf" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function LibraryScreen({ onRead }: { onRead: (id: number) => void }) {
  const { user, signOut } = useSession()
  const { toast } = useToast()
  const { online, saved, savedBooks, remove: removeOffline } = useOffline()

  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [genre, setGenre] = useState('all')
  const [uploadOpen, setUploadOpen] = useState(false)
  /* the drawer and the dialogs read a book off the shelf, which may be a copy
     written before genres existed, so its `genres` may be absent */
  const [selected, setSelected] = useState<SnapshotBook | null>(null)
  const [editing, setEditing] = useState<SnapshotBook | null>(null)
  const [deleting, setDeleting] = useState<SnapshotBook | null>(null)
  const [deletePending, setDeletePending] = useState(false)

  /*
   * The server decides which books a page holds. The search box, the format,
   * the genre and the Unclassified chip are part of the request, so the shelf
   * still shows the set the client filter produced over the whole library — and
   * the count above it is the filtered total, not the loaded page (ADR-0039).
   * The Offline chip cannot travel: what is on this device is not a server fact.
   */
  const libraryQuery = useMemo<LibraryQuery>(
    () => ({
      q: query,
      format:
        filter === 'epub' || filter === 'pdf' || filter === 'azw3'
          ? (filter as BookFormat)
          : undefined,
      genre: genre === 'all' ? undefined : (genre as Genre),
      needsReview: filter === 'review' || undefined,
    }),
    [filter, genre, query],
  )

  const {
    books,
    rail,
    total,
    totalBytes,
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
  } = useLibrary({
    query: libraryQuery,
    onUnauthorized: () => {
      void signOut()
    },
  })

  /* Offline is the one chip the server cannot answer: its shelf is the device */
  const offlineShelf = filter === 'offline'

  /*
   * The genre row is built from the library's genres (the response's facet) and
   * from the loaded books, so an edit that gives a book a new genre earns its
   * chip immediately. A genre no book carries any more cannot stay active: the
   * chip would vanish and leave an empty shelf with nothing pressed. That is
   * why the row, not the facet list, is what the active genre is reconciled
   * against; the Offline chip draws its row from the books on this device,
   * because those are the books it can show.
   */
  const genreItems = useMemo(() => {
    const carried = new Set<Genre>(offlineShelf ? [] : facets)
    for (const book of offlineShelf ? savedBooks : (books ?? [])) {
      for (const name of book.genres ?? []) carried.add(name)
    }

    const chips = GENRES.filter((name) => carried.has(name)).map((name) => ({
      value: name,
      label: genreLabel(name),
    }))

    return chips.length > 0 ? [{ value: 'all', label: 'All genres' }, ...chips] : []
  }, [books, facets, offlineShelf, savedBooks])

  useEffect(() => {
    if (genre === 'all' || loading) return
    if (!genreItems.some((item) => item.value === genre)) setGenre('all')
  }, [genre, genreItems, loading])

  const activeGenre = genre

  /*
   * Search and the chips that select a set are the query, so a live page is
   * already the answer and must not be filtered a second time by a narrower
   * rule (a live hit the client dropped is the shelf lying about its own
   * header). The client's copy of the rule is for the two sets no request
   * answered: the snapshot a cold offline boot shows, and the books saved on
   * this device (ADR-0039).
   */
  const visible = useMemo(() => {
    if (offlineShelf) {
      const deviceQuery: LibraryQuery = {
        q: query,
        genre: genre === 'all' ? undefined : (genre as Genre),
      }
      return savedBooks.filter((book) => matchesQuery(book, deviceQuery))
    }

    const loaded = books ?? []
    return stale === null ? loaded : loaded.filter((book) => matchesQuery(book, libraryQuery))
  }, [books, genre, libraryQuery, offlineShelf, query, savedBooks, stale])

  /* searching is about the grid, not about resuming: the rail steps aside */
  const railBooks = query ? [] : rail

  /*
   * The shelf's own count. Offline is the one chip the server cannot answer, so
   * the shelf is the device's saved set and the sentence above it counts that
   * set too: one sentence, one set (ADR-0039).
   */
  const shown = visible.length
  const savedBytes = useMemo(
    () => savedBooks.reduce((sum, book) => sum + book.size, 0),
    [savedBooks],
  )

  /* coming back online is the moment the snapshot stops being the truth */
  const wasOffline = useRef(false)
  useEffect(() => {
    if (!online) {
      wasOffline.current = true
      return
    }
    if (!wasOffline.current) return
    wasOffline.current = false
    void reload()
  }, [online, reload])

  function handleImported(result: UploadBookResponse) {
    add(result.book, { duplicate: result.duplicate })
    toast({
      message: result.duplicate
        ? `"${result.book.title}" was already in your library`
        : `Imported "${result.book.title}"`,
      tone: result.duplicate ? 'info' : 'success',
    })

    /* a PDF carries no jacket, so page one is painted and kept (ADR-0045) */
    if (result.book.format === 'pdf' && !result.book.hasCover) {
      void attachPdfCover(result.book)
    }
  }

  /**
   * The picture is a cover the server now owns, not a preview: it travels the
   * route the edit dialog uses (ADR-0044), which is why the shelf, the drawer
   * and Remove image need to know nothing about PDFs. A failure is silent on
   * purpose — the generated jacket is already on screen and it is not worse.
   */
  async function attachPdfCover(book: BookDetail) {
    try {
      const cover = await renderPdfCover(book)
      if (!cover) return
      replace(await uploadCover(book.id, cover))
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) void signOut()
    }
  }

  function handleSaved(book: BookSummary) {
    replace(book)
    setSelected((current) => (current?.id === book.id ? book : current))
    toast({ message: `Updated "${book.title}"`, tone: 'success' })
  }

  async function confirmDelete() {
    if (!deleting || deletePending) return

    const target = deleting
    setDeletePending(true)

    try {
      await deleteBook(target.id)
      remove(target.id)
      /* the bytes on this device go with the book, not after it */
      void removeOffline(target.id)
      setSelected((current) => (current?.id === target.id ? null : current))
      setDeleting(null)
      toast({ message: `Deleted "${target.title}"`, tone: 'success' })
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        void signOut()
        return
      }
      toast({ message: libraryErrorMessage(failure), tone: 'danger' })
    } finally {
      setDeletePending(false)
    }
  }

  function clearFilters() {
    setQuery('')
    setFilter('all')
    setGenre('all')
  }

  let content: ReactNode

  if (loading && !books) {
    content = <SkeletonShelf />
  } else if (error && !books) {
    content = (
      <Alert
        tone="danger"
        title="The library could not load"
        action={
          <Button variant="secondary" onClick={() => void reload()}>
            Try again
          </Button>
        }
      >
        {error}
      </Alert>
    )
  } else if (books && books.length === 0 && filter === 'all' && !query && activeGenre === 'all') {
    content = (
      <div className="rounded-2xl bg-paper p-8 ring-1 ring-inset ring-line/80">
        <EmptyState
          title="Your shelf is empty"
          description="Import an EPUB, PDF or AZW3. The title and author come from the file when it has them."
          onUpload={() => setUploadOpen(true)}
        />
      </div>
    )
  } else if (visible.length === 0) {
    content = (
      <EmptyState
        compact
        showUpload={false}
        icon={<SearchX size={18} strokeWidth={1.5} aria-hidden />}
        title="No books match"
        description={
          query
            ? `Nothing matches “${query}”${offlineShelf ? ' among the books saved on this device' : ' with this filter'}.`
            : offlineShelf
              ? savedBooks.length === 0
                ? online
                  ? 'No book is saved on this device yet. Save one from its panel to read it without a network.'
                  : 'This device has no book saved for offline reading, and the library server cannot be reached.'
                : 'No book saved on this device carries this genre.'
              : activeGenre !== 'all'
                ? 'No book in the library carries this genre with the other filters.'
                : 'No book in the library has this format or needs review.'
        }
        action={
          <Button variant="secondary" onClick={clearFilters}>
            Clear filters
          </Button>
        }
      />
    )
  } else {
    /*
     * The browser is the sheet's shelf, the shape the rail already uses: search
     * and filters decide which books stand on it and the width how many rows
     * they take. A click opens the drawer, where the metadata lives.
     */
    content = (
      <Shelf
        rows
        title="All books"
        progress
        books={visible.map((book) => ({
          ...shelfBook(book),
          coverSrc: book.hasCover ? coverUrl(book.id, book.coverVersion ?? 0) : undefined,
          coverSrcSet: book.hasCover ? coverSrcSet(book.id, book.coverVersion ?? 0) : undefined,
        }))}
        onOpen={(book) => {
          const summary = visible.find((item) => String(item.id) === book.id)
          if (summary) setSelected(summary)
        }}
      />
    )
  }

  return (
    <div className="min-h-dvh bg-canvas">
      <header className="sticky top-0 z-header border-b border-line/80 bg-canvas/95 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-sheet items-center justify-between gap-3 px-4 sm:px-6">
          <Wordmark size="small" />
          <div className="flex items-center gap-1.5">
            <ThemeToggle />
            <Button
              icon={<Plus size={14} strokeWidth={2} aria-hidden />}
              onClick={() => setUploadOpen(true)}
            >
              Import
            </Button>
            <IconButton label="Sign out" onClick={() => void signOut()}>
              <LogOut size={15} strokeWidth={1.8} aria-hidden />
            </IconButton>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-sheet px-4 pb-16 pt-8 sm:px-6">
        <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">
              Your library
            </p>
            <h1 className="mt-1.5 font-display text-display tracking-tight text-ink">Shelf</h1>
            <p className="mt-1 text-meta text-ink-soft">
              {books
                ? offlineShelf
                  ? `${
                      shown === savedBooks.length
                        ? `${savedBooks.length} ${savedBooks.length === 1 ? 'book' : 'books'}`
                        : `${shown} of ${savedBooks.length} books`
                    } saved on this device · ${formatBytes(savedBytes)}`
                  : `${
                      shown === total ? `${total} ${total === 1 ? 'book' : 'books'}` : `${shown} of ${total} books`
                    } · ${formatBytes(totalBytes)} on the server`
                : 'Opening your shelf…'}
              {saved.size > 0 && !offlineShelf && ` · ${saved.size} saved offline`}
              {user && ` · signed in as ${user.username}`}
            </p>
          </div>

          <div className="flex w-full flex-col gap-2.5 lg:w-auto lg:items-end">
            <SearchField
              placeholder="Search title, author, subject or genre"
              value={query}
              onChange={setQuery}
              className="w-full lg:w-80"
            />
            {/* both chip rows are named: the first one is not "formats", it also
                carries Offline and Unclassified, so a screen reader needs the
                label to tell the two groups apart */}
            <div role="group" aria-label="Filter the shelf">
              <FilterChips items={FILTERS} value={filter} onChange={setFilter} />
            </div>
            {genreItems.length > 0 && (
              <div role="group" aria-label="Filter by genre">
                <FilterChips items={genreItems} value={activeGenre} onChange={setGenre} />
              </div>
            )}
          </div>
        </div>

        {stale !== null && (
          <Alert
            tone="warning"
            title="Showing the catalogue saved on this device"
            className="mb-6"
          >
            The library server cannot be reached. Saved books still open and your place is kept
            here; everything else waits until the server answers. Last synced{' '}
            {formatDate(stale)}.
          </Alert>
        )}

        {railBooks.length > 0 && (
          <Shelf
            title="Continue reading"
            books={railBooks.map((book) => ({
              ...shelfBook(book),
              coverSrc: book.hasCover ? coverUrl(book.id, book.coverVersion ?? 0) : undefined,
          coverSrcSet: book.hasCover ? coverSrcSet(book.id, book.coverVersion ?? 0) : undefined,
            }))}
            progress
            className="mb-9"
            onOpen={(book) => onRead(Number(book.id))}
          />
        )}

        {content}

        {/* A page is not the library: the shelf appends when the owner asks, and
            the button is a real control, so the keyboard reaches it (ADR-0039).
            The Offline shelf is the device's own set, not a page, so there is
            nothing to load past it and no button to offer. */}
        {cursor !== null && !offlineShelf && (
          <div className="mt-8 flex flex-col items-center gap-2.5">
            <Button
              variant="secondary"
              onClick={() => void loadMore()}
              disabled={loadingMore || loading}
            >
              {loadingMore ? 'Loading more…' : 'Load more'}
            </Button>
            <p role="status" className="text-meta text-ink-soft">
              Showing {shown} of {total}
            </p>
          </div>
        )}

        {moreError && (
          <Alert
            tone="danger"
            title="The next page could not load"
            className="mt-6"
            action={
              <Button variant="secondary" onClick={() => void loadMore()}>
                Try again
              </Button>
            }
          >
            {moreError}
          </Alert>
        )}
      </main>

      <UploadDialog
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onImported={handleImported}
        onUnauthorized={() => void signOut()}
      />

      <BookDrawer
        book={selected}
        onClose={() => setSelected(null)}
        onRead={(book) => {
          setSelected(null)
          onRead(book.id)
        }}
        onEdit={(book) => setEditing(book)}
        onDelete={(book) => setDeleting(book)}
      />

      <EditBookDialog
        book={editing}
        onClose={() => setEditing(null)}
        onSaved={handleSaved}
        onCoverSaved={handleSaved}
        onUnauthorized={() => void signOut()}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        title={deleting ? `Delete "${deleting.title}"?` : 'Delete this book?'}
        description="The file, its cover and its metadata are removed from the server. This cannot be undone."
        confirmLabel={deletePending ? 'Deleting…' : 'Delete'}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          if (!deletePending) setDeleting(null)
        }}
      />
    </div>
  )
}
