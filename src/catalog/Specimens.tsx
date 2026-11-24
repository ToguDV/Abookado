import { Bookmark, Download, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AvatarButton } from '../components/AvatarButton'
import { BookCover } from '../components/BookCover'
import { BookPage } from '../components/BookPage'
import { Button, IconButton } from '../components/Button'
import { ContinueReadingCard } from '../components/ContinueReadingCard'
import { Dropzone, type DroppedFile } from '../components/Dropzone'
import { EmptyState } from '../components/EmptyState'
import { FileBadge } from '../components/FileBadge'
import { FilterChips } from '../components/FilterChips'
import { PreviewSheet } from '../components/PreviewSheet'
import { ProgressBar, ProgressRing } from '../components/Progress'
import { ReaderToolbar } from '../components/ReaderToolbar'
import { SearchField } from '../components/SearchField'
import { SegmentedTabs } from '../components/SegmentedTabs'
import { Shelf } from '../components/Shelf'
import { ThemeToggle } from '../components/ThemeToggle'
import { SidebarNav } from '../components/SidebarNav'
import { SpineShelf } from '../components/SpineShelf'
import { Toast } from '../components/Toast'
import { UploadRow, type UploadState } from '../components/UploadRow'
import { Wordmark } from '../components/Wordmark'
import type { LibraryBook } from '../lib/books'
import { books, byStatus } from '../lib/books'

const reading = byStatus('reading')
const next = byStatus('next')

export function WordmarkSpecimen() {
  return <Wordmark />
}

export function SidebarSpecimen() {
  return (
    <div className="flex w-full justify-center">
      <SidebarNav book={reading[0]} className="h-[404px]" />
    </div>
  )
}

export function AvatarSpecimen() {
  return <AvatarButton />
}

export function ThemeToggleSpecimen() {
  return <ThemeToggle />
}

export function TabsSpecimen() {
  const tabs: { value: 'shelves' | 'all'; label: string }[] = [
    { value: 'shelves', label: 'Shelves' },
    { value: 'all', label: 'All books' },
  ]
  const [value, setValue] = useState<'shelves' | 'all'>('shelves')
  return <SegmentedTabs tabs={tabs} value={value} onChange={setValue} />
}

export function SearchSpecimen() {
  return <SearchField className="w-full max-w-[320px]" />
}

export function ChipsSpecimen() {
  const items = [
    { value: 'all', label: 'All' },
    { value: 'epub', label: 'EPUB' },
    { value: 'pdf', label: 'PDF' },
    { value: 'finished', label: 'Finished' },
  ]
  const [value, setValue] = useState('all')
  return <FilterChips items={items} value={value} onChange={setValue} />
}

export function CoverSpecimen() {
  return (
    <div className="flex items-end gap-3">
      <BookCover book={reading[0]} className="h-[142px]" progress interactive />
      <BookCover book={reading[1]} className="h-[158px]" interactive />
      <BookCover book={next[0]} className="h-[130px]" interactive />
    </div>
  )
}

export function PageSpecimen() {
  return (
    <div className="h-[250px]">
      <BookPage book={books[0]} number={1} />
    </div>
  )
}

export function ProgressSpecimen() {
  return (
    <div className="w-full max-w-[240px] space-y-6">
      <div className="space-y-2">
        <div className="flex items-baseline justify-between font-mono text-[9px] uppercase tracking-[0.12em] text-ink-muted">
          <span>62%</span>
          <span>142 / 240</span>
        </div>
        <ProgressBar value={0.62} />
      </div>
      <div className="flex items-center gap-5">
        <ProgressRing value={0.18} />
        <ProgressRing value={0.62} size={40} />
        <ProgressRing value={0.85} />
      </div>
    </div>
  )
}

export function ContinueSpecimen() {
  return <ContinueReadingCard book={reading[0]} className="max-w-[250px]" />
}

export function ShelfSpecimen({ onOpen }: { onOpen: (book: LibraryBook) => void }) {
  return <Shelf title="All books" books={books.slice(0, 8)} progress action onOpen={onOpen} />
}

export function SpineSpecimen({ onOpen }: { onOpen: (book: LibraryBook) => void }) {
  return <SpineShelf books={books} onOpen={onOpen} initialId="summer" />
}

export function PreviewSpecimen({ onOpen }: { onOpen: (book: LibraryBook) => void }) {
  return (
    <div className="flex w-full justify-center">
      <PreviewSheet book={books[0]} compact className="max-w-[560px]" onExpand={() => onOpen(books[0])} />
    </div>
  )
}

type Pending = DroppedFile & { progress: number; state: UploadState }

export function DropzoneSpecimen() {
  const [rows, setRows] = useState<Pending[]>([])

  useEffect(() => {
    if (!rows.some((row) => row.state === 'uploading')) return
    const timer = setTimeout(() => {
      setRows((current) =>
        current.map((row) => {
          if (row.state !== 'uploading') return row
          const progress = Math.min(100, row.progress + 16)
          return { ...row, progress, state: progress >= 100 ? 'done' : 'uploading' }
        }),
      )
    }, 420)
    return () => clearTimeout(timer)
  }, [rows])

  return (
    <div className="w-full max-w-[420px] space-y-2">
      <Dropzone
        onFiles={(files) =>
          setRows((current) => [
            ...current,
            ...files.map((file) => ({ ...file, progress: 10, state: 'uploading' as const })),
          ])
        }
      />
      {rows.map((row) => (
        <UploadRow
          key={row.id}
          name={row.name}
          format={row.format}
          progress={row.progress}
          state={row.state}
          onCancel={() => setRows((current) => current.filter((item) => item.id !== row.id))}
        />
      ))}
    </div>
  )
}

export function UploadRowSpecimen() {
  const rows: { name: string; format: 'epub' | 'pdf'; progress: number; state: UploadState }[] = [
    { name: 'Noon in Ashes — Leon Vasari.epub', format: 'epub', progress: 64, state: 'uploading' },
    { name: 'The Silent Valley.pdf', format: 'pdf', progress: 100, state: 'done' },
    { name: 'The Blue Hour.epub', format: 'epub', progress: 32, state: 'error' },
  ]

  return (
    <div className="w-full max-w-[430px] space-y-2">
      {rows.map((row) => (
        <UploadRow key={row.name} name={row.name} format={row.format} progress={row.progress} state={row.state} />
      ))}
    </div>
  )
}

export function FileBadgeSpecimen() {
  return (
    <div className="flex items-center gap-2">
      <FileBadge format="epub" />
      <FileBadge format="pdf" />
      <FileBadge format="epub" size="sm" />
      <FileBadge format="pdf" size="sm" />
    </div>
  )
}

export function ToolbarSpecimen() {
  const [page, setPage] = useState(12)
  const [bookmarked, setBookmarked] = useState(true)

  return (
    <div className="w-full max-w-[400px]">
      <ReaderToolbar
        page={page}
        pages={240}
        onPrev={() => setPage((value) => Math.max(1, value - 1))}
        onNext={() => setPage((value) => Math.min(240, value + 1))}
        bookmarked={bookmarked}
        onBookmark={() => setBookmarked((value) => !value)}
      />
    </div>
  )
}

export function ButtonSpecimen() {
  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <Button icon={<Plus size={14} aria-hidden />}>Upload a book</Button>
      <Button variant="secondary">Open reader</Button>
      <Button variant="quiet">Full shelf</Button>
    </div>
  )
}

export function IconButtonSpecimen() {
  return (
    <div className="flex items-center gap-2">
      <IconButton label="Bookmark">
        <Bookmark size={15} aria-hidden />
      </IconButton>
      <IconButton label="Download" variant="outline">
        <Download size={15} aria-hidden />
      </IconButton>
      <IconButton label="Add book" variant="solid">
        <Plus size={15} aria-hidden />
      </IconButton>
    </div>
  )
}

export function ToastSpecimen() {
  return <Toast />
}

export function EmptySpecimen() {
  return <EmptyState />
}
