import { LogOut, Plus, SearchX } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  GENRES,
  genreLabel,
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
import { ApiError, coverUrl, deleteBook, libraryErrorMessage } from '../lib/api'
import { shelfBook } from '../lib/covers'
import { formatBytes, formatDate, normalizeForSearch } from '../lib/format'
import { useOffline } from '../lib/offline'
import type { SnapshotBook } from '../lib/offlineStore'
import { useSession } from '../lib/session'
import { useLibrary } from '../lib/useLibrary'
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

/** A book at 99.5% is finished often enough: the rail is for what is still open. */
const FINISHED_AT = 0.995
const RAIL_SIZE = 6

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
  const { online, saved, remove: removeOffline } = useOffline()
  const { books, loading, error, stale, reload, add, replace, remove } = useLibrary({
    onUnauthorized: () => {
      void signOut()
    },
  })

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

  const totalBytes = useMemo(
    () => (books ?? []).reduce((sum, book) => sum + book.size, 0),
    [books],
  )

  /*
   * The genre row is built from the shelf, not from `GENRES`: an empty chip that
   * matches nothing is a dead end. The order is still the canonical one, so the
   * row moves only when a book arrives or leaves.
   */
  const genreItems = useMemo(() => {
    const carried = new Set<Genre>()
    for (const book of books ?? []) {
      for (const name of book.genres ?? []) carried.add(name)
    }

    const chips = GENRES.filter((name) => carried.has(name)).map((name) => ({
      value: name,
      label: genreLabel(name),
    }))

    return chips.length > 0 ? [{ value: 'all', label: 'All genres' }, ...chips] : []
  }, [books])

  /*
   * The selection is reconciled with the shelf before it is applied: a genre no
   * book carries any more cannot stay active, or the filter outlives the chip
   * that named it and an edit or a delete leaves the shelf empty with nothing
   * pressed. Editing the genre back brings the chip, and the filter, back.
   */
  const activeGenre = genreItems.some((item) => item.value === genre) ? genre : 'all'

  const visible = useMemo(() => {
    const needle = normalizeForSearch(query)

    return (books ?? []).filter((book) => {
      if (filter === 'review' && !book.needsReview) return false
      if (filter === 'offline' && !saved.has(book.id)) return false
      if (filter !== 'all' && filter !== 'review' && filter !== 'offline' && book.format !== filter) {
        return false
      }
      if (activeGenre !== 'all' && !(book.genres ?? []).some((name) => name === activeGenre)) {
        return false
      }
      if (!needle) return true

      return normalizeForSearch(
        [
          book.title,
          ...book.authors,
          ...book.subjects,
          ...(book.genres ?? []).flatMap((name) => [name, genreLabel(name)]),
        ].join(' '),
      ).includes(needle)
    })
  }, [activeGenre, books, filter, query, saved])

  /*
   * The rail is the shelf: the books that are still open, most recently read
   * first. It comes from the same list request — `progress` and `lastReadAt`
   * are part of `BookSummary` — and steps aside while a search is running, since
   * searching is about the grid, not about resuming.
   */
  const rail = useMemo(() => {
    if (query) return []

    return (books ?? [])
      .filter((book) => book.progress !== null && book.progress < FINISHED_AT)
      .sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0))
      .slice(0, RAIL_SIZE)
  }, [books, query])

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
    add(result.book)
    toast({
      message: result.duplicate
        ? `"${result.book.title}" was already in your library`
        : `Imported "${result.book.title}"`,
      tone: result.duplicate ? 'info' : 'success',
    })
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
  } else if (books && books.length === 0) {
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
            ? `Nothing matches “${query}” with this filter.`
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
          coverSrc: book.hasCover ? coverUrl(book.id) : undefined,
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
                ? `${books.length} ${books.length === 1 ? 'book' : 'books'} · ${formatBytes(totalBytes)} on the server`
                : 'Opening your shelf…'}
              {saved.size > 0 && ` · ${saved.size} saved offline`}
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

        {rail.length > 0 && (
          <Shelf
            title="Continue reading"
            books={rail.map((book) => ({
              ...shelfBook(book),
              coverSrc: book.hasCover ? coverUrl(book.id) : undefined,
            }))}
            progress
            className="mb-9"
            onOpen={(book) => onRead(Number(book.id))}
          />
        )}

        {content}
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
