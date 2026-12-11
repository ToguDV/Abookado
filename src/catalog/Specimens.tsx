import { Bookmark, Download, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { AnnotationsPanel, type Annotation } from '../components/AnnotationsPanel'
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
import { ReaderSettings, type ReaderSettingsValue } from '../components/ReaderSettings'
import { ReaderToolbar } from '../components/ReaderToolbar'
import { SearchField } from '../components/SearchField'
import { SegmentedTabs } from '../components/SegmentedTabs'
import { Shelf } from '../components/Shelf'
import { TableOfContents, type Chapter } from '../components/TableOfContents'
import { ThemeToggle } from '../components/ThemeToggle'
import { SidebarNav } from '../components/SidebarNav'
import { SpineShelf } from '../components/SpineShelf'
import { Toast } from '../components/Toast'
import { useToast } from '../components/ToastProvider'
import { UploadRow, type UploadState } from '../components/UploadRow'
import { Wordmark } from '../components/Wordmark'
import type { LibraryBook } from '../lib/books'
import { books, byStatus } from '../lib/books'
import palette from '../lib/palette.json'
import { usePersistentState } from '../lib/usePersistentState'

const reading = byStatus('reading')
const next = byStatus('next')

/**
 * The sheet has no external images, so this data URI stands in for the cover an
 * EPUB carries: `BookCover` paints it over the generated jacket and falls back
 * to the jacket when it does not load. The colours come from the palette.
 */
const fileCover = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 150">` +
    `<rect width="100" height="150" fill="${palette.axolotl}"/>` +
    `<circle cx="50" cy="62" r="26" fill="none" stroke="${palette.vanilla}" stroke-width="2"/>` +
    `<path d="M14 120h72" stroke="${palette.jet}" stroke-width="5"/>` +
    `</svg>`,
)}`

/**
 * The pale jacket a reading rail used to disappear into: same stand-in, in the
 * lightest palette colour, so the specimen proves the bar over a white cover.
 */
const paleCover = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 150">` +
    `<rect width="100" height="150" fill="${palette.vanilla}"/>` +
    `<circle cx="50" cy="64" r="25" fill="none" stroke="${palette.morning}" stroke-width="1.5"/>` +
    `<path d="M26 112h48" stroke="${palette.morning}" stroke-width="2"/>` +
    `</svg>`,
)}`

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
      <BookCover book={reading[1]} className="h-[158px]" coverSrc={paleCover} progress interactive />
      <BookCover book={reading[2]} className="h-[130px]" coverSrc={fileCover} progress interactive />
      <BookCover book={next[1]} className="h-[150px]" coverSrc={fileCover} interactive />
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
        <div className="flex items-baseline justify-between font-mono text-eyebrow uppercase tracking-widest text-ink-muted">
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
  const { toast } = useToast()

  return (
    <div className="w-full space-y-9">
      <Shelf
        title="Continue reading"
        books={books.slice(0, 6).map((book, index) =>
          index === 1 ? { ...book, coverSrc: fileCover } : book,
        )}
        progress
        action
        onAction={() =>
          toast({ message: 'The rail is the sheet\u2019s horizontal shelf', tone: 'info' })
        }
        onOpen={onOpen}
      />

      <Shelf title="All books" books={books} rows progress onOpen={onOpen} />
    </div>
  )
}

export function SpineSpecimen({ onOpen }: { onOpen: (book: LibraryBook) => void }) {
  return <SpineShelf books={books} onOpen={onOpen} initialId="summer" />
}

export function PreviewSpecimen({ onOpen }: { onOpen: (book: LibraryBook) => void }) {
  return (
    <div className="flex w-full justify-center">
      <PreviewSheet book={books[0]} compact className="max-w-panel" onExpand={() => onOpen(books[0])} />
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
  const [size, setSize] = useState(100)
  const [bookmarked, setBookmarked] = useState(true)

  return (
    <div className="w-full max-w-[400px]">
      <ReaderToolbar
        page={page}
        pages={240}
        onPrev={() => setPage((value) => Math.max(1, value - 1))}
        onNext={() => setPage((value) => Math.min(240, value + 1))}
        onDecrease={() => setSize((value) => Math.max(80, value - 5))}
        onIncrease={() => setSize((value) => Math.min(140, value + 5))}
        bookmarked={bookmarked}
        onBookmark={() => setBookmarked((value) => !value)}
      />
      <p className="mt-2 px-1 font-mono text-eyebrow uppercase tracking-widest text-ink-muted">
        {size}% text
      </p>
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

const chapters: Chapter[] = [
  { id: 'part-1', title: 'Part One', page: 1, progress: 1 },
  { id: 'ch-1', title: 'The letter', depth: 1, page: 3, progress: 1 },
  { id: 'ch-2', title: 'Noon', depth: 1, page: 24, progress: 0.6 },
  { id: 'ch-3', title: 'Ashes', depth: 1, page: 48, progress: 1 },
  { id: 'part-2', title: 'Part Two', page: 74, progress: 0.2 },
  { id: 'ch-4', title: 'The second letter', depth: 1, page: 76 },
  { id: 'ch-5', title: 'A quiet house', depth: 2, page: 91 },
  { id: 'ch-6', title: 'Epilogue', depth: 1, page: 220 },
]

export function TableOfContentsSpecimen() {
  const [current, setCurrent] = useState('ch-2')
  const label = chapters.find((chapter) => chapter.id === current)?.title ?? current

  return (
    <div className="w-full max-w-[280px]">
      <div className="rounded-2xl bg-paper p-3 ring-1 ring-inset ring-line">
        <TableOfContents chapters={chapters} currentId={current} onSelect={(id) => setCurrent(id)} />
      </div>
      <p className="mt-2 px-1 font-mono text-eyebrow uppercase tracking-widest text-ink-muted">
        Current: {label}
      </p>
    </div>
  )
}

export function ReaderSettingsSpecimen() {
  const [settings, setSettings] = usePersistentState<ReaderSettingsValue>('library-reader-settings-demo', {
    size: 100,
    lineHeight: 1.55,
    theme: 'paper',
    margins: 'normal',
    pageSwipe: 'steady',
  })

  return (
    <div className="flex flex-wrap items-start justify-center gap-4">
      <div className="flex flex-col items-center gap-3">
        <ReaderSettings value={settings} onChange={setSettings} />
        <p className="font-mono text-eyebrow uppercase tracking-widest text-ink-muted">
          {settings.size}% · {settings.lineHeight.toFixed(2)}× · {settings.theme} · {settings.margins} · {settings.pageSwipe}
        </p>
      </div>
      <div className="flex flex-col items-center gap-3">
        <ReaderSettings value={settings} onChange={setSettings} variant="pdf" />
        <p className="font-mono text-eyebrow uppercase tracking-widest text-ink-muted">
          PDF · {settings.size}% zoom
        </p>
      </div>
    </div>
  )
}

const initialAnnotations: Annotation[] = [
  {
    id: 'a1',
    kind: 'highlight',
    page: 42,
    excerpt: 'The letter arrives twice, and nobody mentions it.',
    color: 'sage',
    createdAt: '12 Mar',
  },
  {
    id: 'a2',
    kind: 'note',
    page: 57,
    excerpt: 'She kept the second envelope in the drawer.',
    note: 'Compare with the opening of chapter two.',
    color: 'sand',
    createdAt: '14 Mar',
  },
  { id: 'a3', kind: 'bookmark', page: 88, color: 'moss', createdAt: '18 Mar' },
  /* made with no network: it has an id, a place and no server row yet */
  {
    id: 'a4',
    kind: 'highlight',
    page: 103,
    excerpt: 'A passage marked on a train, with the library out of reach.',
    color: 'opal',
    createdAt: 'Today',
    pending: true,
  },
]

export function AnnotationsSpecimen() {
  const [annotations, setAnnotations] = useState(initialAnnotations)
  const [status, setStatus] = useState<string | null>(null)

  return (
    <div className="w-full max-w-[330px]">
      <AnnotationsPanel
        annotations={annotations}
        onJump={(annotation) => setStatus(`Jumped to page ${annotation.page}`)}
        onEdit={(annotation) => setStatus(`Editing the ${annotation.kind} on page ${annotation.page}`)}
        onDelete={(annotation) => {
          setAnnotations((current) => current.filter((item) => item.id !== annotation.id))
          setStatus(`Deleted the ${annotation.kind} on page ${annotation.page}`)
        }}
      />
      <p role="status" className="mt-2 min-h-[1.4em] px-1 font-mono text-eyebrow uppercase tracking-widest text-ink-muted">
        {status}
      </p>
    </div>
  )
}
