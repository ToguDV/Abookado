import { BookOpen, Bookmark, Download, FolderPlus, Mail, Menu, MoreHorizontal, Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Accordion, type AccordionItem } from '../components/Accordion'
import { Alert } from '../components/Alert'
import { Badge } from '../components/Badge'
import { Button, IconButton } from '../components/Button'
import { Card } from '../components/Card'
import { Checkbox } from '../components/Checkbox'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Dialog } from '../components/Dialog'
import { Divider } from '../components/Divider'
import { Drawer } from '../components/Drawer'
import { DropdownMenu } from '../components/DropdownMenu'
import { FilterChips } from '../components/FilterChips'
import { Kbd } from '../components/Kbd'
import { LoginScreen } from '../components/LoginScreen'
import { Popover } from '../components/Popover'
import { ProgressBar } from '../components/Progress'
import { RadioGroup } from '../components/RadioGroup'
import { Select } from '../components/Select'
import { RangeSlider, Slider } from '../components/Slider'
import { SegmentedTabs } from '../components/SegmentedTabs'
import { Skeleton } from '../components/Skeleton'
import { Spinner } from '../components/Spinner'
import { Switch } from '../components/Switch'
import { SidebarNav } from '../components/SidebarNav'
import { TextField } from '../components/TextField'
import { Textarea } from '../components/Textarea'
import { useToast } from '../components/ToastProvider'
import { Tooltip } from '../components/Tooltip'
import { books } from '../lib/books'

export function BadgeSpecimen() {
  return (
    <div className="flex flex-col items-center gap-2.5">
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <Badge tone="accent" dot>
          Reading
        </Badge>
        <Badge tone="neutral">Next up</Badge>
        <Badge tone="danger">Failed</Badge>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <Badge tone="neutral">Waiting for the server</Badge>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        <Badge size="sm" tone="warning">
          Draft
        </Badge>
        <Badge size="sm" tone="neutral">
          Epub
        </Badge>
        <Badge size="sm" tone="accent" dot>
          Synced
        </Badge>
        <Badge size="sm" tone="neutral">
          Slow
        </Badge>
      </div>
    </div>
  )
}

export function KbdSpecimen() {
  const rows = [
    { label: 'Search library', keys: ['Ctrl', 'K'] },
    { label: 'Next page', keys: ['PgDn'] },
    { label: 'Close reader', keys: ['Esc'] },
  ]

  return (
    <div className="w-full max-w-[250px] space-y-3">
      {rows.map((row) => (
        <div key={row.label} className="flex items-center justify-between gap-3">
          <span className="text-body text-ink-soft">{row.label}</span>
          <span className="flex items-center gap-1">
            {row.keys.map((key) => (
              <Kbd key={key}>{key}</Kbd>
            ))}
          </span>
        </div>
      ))}
    </div>
  )
}

export function DividerSpecimen() {
  return (
    <div className="w-full max-w-[240px] space-y-5">
      <div className="flex h-8 items-center justify-center gap-3 text-body text-ink-soft">
        <span>EPUB</span>
        <Divider orientation="vertical" />
        <span>PDF</span>
        <Divider orientation="vertical" />
        <span>All</span>
      </div>
      <Divider />
      <Divider label="or" />
    </div>
  )
}

export function CardSpecimen() {
  return (
    <Card
      className="max-w-[270px]"
      eyebrow="Continue reading"
      title="Noon in Ashes"
      actions={
        <IconButton label="Book options" size="sm">
          <MoreHorizontal size={14} aria-hidden />
        </IconButton>
      }
      footer={
        <>
          <span className="font-mono text-eyebrow uppercase tracking-caps text-ink-muted">62% read</span>
          <Button variant="quiet" className="h-7 px-2 text-meta">
            Resume
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        <p className="text-meta text-ink-muted">Leon Vasari · 1971 · EPUB</p>
        <ProgressBar value={0.62} />
      </div>
    </Card>
  )
}

export function AlertSpecimen() {
  const [failed, setFailed] = useState(true)

  return (
    <div className="w-full max-w-[300px] space-y-2">
      <Alert tone="info" title="Sync complete">
        All 12 books are up to date.
      </Alert>
      <Alert
        tone="warning"
        title="Storage almost full"
        action={
          <Button variant="secondary" className="h-7 px-2.5 text-meta">
            Manage
          </Button>
        }
      >
        120 MB left on this device.
      </Alert>
      {failed ? (
        <Alert tone="danger" title="Upload failed" onDismiss={() => setFailed(false)}>
          The file is damaged or protected.
        </Alert>
      ) : (
        <button
          type="button"
          onClick={() => setFailed(true)}
          className="font-mono text-eyebrow uppercase tracking-widest text-ink-muted transition-colors duration-base hover:text-accent"
        >
          Show failed upload
        </button>
      )}
    </div>
  )
}

export function TooltipSpecimen() {
  return (
    <div className="grid place-items-center gap-3">
      <Tooltip label="Bookmark page" side="top">
        <IconButton label="Bookmark page" variant="outline">
          <Bookmark size={15} aria-hidden />
        </IconButton>
      </Tooltip>
      <div className="flex items-center gap-3">
        <Tooltip label="Download EPUB" side="left">
          <IconButton label="Download EPUB" variant="outline">
            <Download size={15} aria-hidden />
          </IconButton>
        </Tooltip>
        <Tooltip label="Remove book" side="right">
          <IconButton label="Remove book" variant="outline">
            <Trash2 size={15} aria-hidden />
          </IconButton>
        </Tooltip>
      </div>
      <Tooltip label="Move to shelf" side="bottom">
        <IconButton label="Move to shelf" variant="outline">
          <FolderPlus size={15} aria-hidden />
        </IconButton>
      </Tooltip>
    </div>
  )
}

export function SkeletonSpecimen() {
  return (
    <div role="status" aria-label="Loading shelf" className="w-full max-w-[360px] space-y-6">
      <div className="flex items-center gap-4">
        <Skeleton variant="cover" className="w-16 shrink-0" />
        <div className="flex-1 space-y-2.5">
          <Skeleton />
          <Skeleton className="w-3/4" />
          <Skeleton className="h-2 w-1/3" />
        </div>
      </div>

      <div>
        <div className="flex items-end gap-3.5">
          <Skeleton variant="cover" className="h-[144px] w-[96px] shrink-0" />
          <Skeleton variant="cover" className="h-[160px] w-[107px] shrink-0" />
          <Skeleton variant="cover" className="h-[138px] w-[92px] shrink-0" />
        </div>
        <div aria-hidden>
          <div className="h-[2px] bg-plank-top shadow-shelf-top" />
          <div className="h-[9px] bg-plank shadow-shelf" />
        </div>
      </div>
    </div>
  )
}

export function TextFieldSpecimen() {
  return (
    <div className="w-full max-w-[260px] space-y-3.5">
      <TextField
        label="Shelf name"
        defaultValue="Favourites"
        hint="Shown in the sidebar."
        icon={<Bookmark size={14} aria-hidden />}
      />
      <TextField
        label="Email"
        type="email"
        defaultValue="sofia@"
        error="Enter a valid email address."
        icon={<Mail size={14} aria-hidden />}
      />
    </div>
  )
}

export function LoginScreenSpecimen() {
  const [state, setState] = useState<'sign-in' | 'checking' | 'error'>('sign-in')
  const tabs = [
    { value: 'sign-in', label: 'Sign in' },
    { value: 'checking', label: 'Checking' },
    { value: 'error', label: 'Error' },
  ] as const

  return (
    <div className="w-full space-y-3">
      <div className="flex justify-center">
        <SegmentedTabs
          tabs={[...tabs]}
          value={state}
          onChange={(next) => setState(next)}
        />
      </div>
      <div className="mx-auto h-[520px] w-full max-w-auth overflow-hidden rounded-2xl ring-1 ring-inset ring-line/70">
        <LoginScreen
          pending={state === 'checking'}
          error={state === 'error' ? 'Wrong username or password.' : undefined}
          onSubmit={() => setState('error')}
        />
      </div>
    </div>
  )
}

export function TextareaSpecimen() {
  const [note, setNote] = useState('Chapter 4. The letter arrives twice, and nobody mentions it.')

  return (
    <Textarea
      className="max-w-[260px]"
      label="Reading note"
      rows={3}
      value={note}
      maxLength={140}
      hint="Only you can see this."
      onChange={(event) => setNote(event.target.value)}
    />
  )
}

export function SelectSpecimen() {
  return (
    <div className="w-full max-w-[240px] space-y-3.5">
      <Select
        label="Sort by"
        defaultValue="recent"
        options={[
          { value: 'recent', label: 'Recently read' },
          { value: 'title', label: 'Title A–Z' },
          { value: 'author', label: 'Author' },
        ]}
      />
      <Select
        label="Format"
        defaultValue="all"
        options={[
          { value: 'all', label: 'All formats' },
          { value: 'epub', label: 'EPUB' },
          { value: 'pdf', label: 'PDF' },
        ]}
      />
    </div>
  )
}

export function SwitchSpecimen() {
  const [sync, setSync] = useState(true)
  const [wifi, setWifi] = useState(false)

  return (
    <div className="w-full max-w-[280px] space-y-4">
      <Switch label="Sync progress" description="Across all my devices." checked={sync} onChange={setSync} />
      <Switch label="Download on Wi-Fi only" checked={wifi} onChange={setWifi} />
      <Switch label="Reduce motion" checked={false} disabled />
    </div>
  )
}

export function CheckboxSpecimen() {
  const [remember, setRemember] = useState(true)
  const [stats, setStats] = useState(false)
  const [news, setNews] = useState(true)

  return (
    <div className="w-full max-w-[280px] space-y-3.5">
      <Checkbox label="Remember my place" checked={remember} onChange={setRemember} />
      <Checkbox
        label="Show reading stats"
        description="Page count and minutes per session."
        checked={stats}
        onChange={setStats}
      />
      <Checkbox label="Email me new arrivals" checked={news} onChange={setNews} />
    </div>
  )
}

export function RadioSpecimen() {
  const [value, setValue] = useState('recent')

  return (
    <RadioGroup
      className="max-w-[250px]"
      label="Sort shelves by"
      value={value}
      onChange={setValue}
      options={[
        { value: 'recent', label: 'Recently read', description: 'Last opened first.' },
        { value: 'title', label: 'Title' },
        { value: 'author', label: 'Author' },
      ]}
    />
  )
}

export function DropdownSpecimen() {
  return (
    <div className="flex w-full max-w-[300px] items-center justify-between gap-4 self-start">
      <span className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">Noon in Ashes</span>
      <DropdownMenu
        label="Book actions"
        items={[
          { value: 'shelf', label: 'Move to shelf', icon: <FolderPlus size={14} aria-hidden /> },
          { value: 'download', label: 'Download EPUB', icon: <Download size={14} aria-hidden /> },
          { separator: true },
          { value: 'remove', label: 'Remove book', icon: <Trash2 size={14} aria-hidden />, danger: true },
        ]}
      />
    </div>
  )
}

export function DialogSpecimen() {
  const [open, setOpen] = useState(false)
  const [file, setFile] = useState(true)

  return (
    <div className="flex justify-center">
      <Button variant="secondary" icon={<Trash2 size={14} aria-hidden />} onClick={() => setOpen(true)}>
        Remove book
      </Button>
      <Dialog
        open={open}
        title="Remove from library?"
        description="“Noon in Ashes” and its reading progress will be removed from this device."
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button variant="quiet" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => setOpen(false)}>
              Remove
            </Button>
          </>
        }
      >
        <Checkbox label="Also delete the downloaded file" checked={file} onChange={setFile} />
      </Dialog>
    </div>
  )
}

export function PopoverSpecimen() {
  const [format, setFormat] = useState('all')
  const [applied, setApplied] = useState('all')

  return (
    <div className="flex flex-col items-center gap-3">
      <Popover
        label="Filter library"
        placement="bottom-start"
        panelClassName="space-y-3"
        trigger={
          <IconButton label="Filter library" variant="outline">
            <SlidersHorizontal size={15} aria-hidden />
          </IconButton>
        }
      >
        {(close) => (
          <>
            <div className="flex items-center justify-between gap-2">
              <p className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">Filter by</p>
              <button
                type="button"
                onClick={close}
                className="font-mono text-eyebrow uppercase tracking-widest text-ink-muted transition-colors duration-base hover:text-accent"
              >
                Close
              </button>
            </div>
            <FilterChips
              items={[
                { value: 'all', label: 'All' },
                { value: 'epub', label: 'EPUB' },
                { value: 'pdf', label: 'PDF' },
              ]}
              value={format}
              onChange={setFormat}
            />
            <Button
              className="h-8 w-full text-meta"
              onClick={() => {
                setApplied(format)
                close()
              }}
            >
              Apply filter
            </Button>
          </>
        )}
      </Popover>
      <p className="font-mono text-eyebrow uppercase tracking-widest text-ink-muted">Applied: {applied}</p>
    </div>
  )
}

const accordionItems: AccordionItem[] = [
  {
    id: 'chapters',
    title: 'Chapters',
    subtitle: '8 entries',
    icon: <BookOpen size={14} aria-hidden />,
    content: (
      <ul className="space-y-1">
        <li>Part One · The letter</li>
        <li>Noon</li>
        <li>Ashes</li>
      </ul>
    ),
  },
  {
    id: 'download',
    title: 'Download options',
    subtitle: 'EPUB · 1.2 MB',
    icon: <Download size={14} aria-hidden />,
    content: <p>Original file, cover image and reading progress are kept on this device.</p>,
  },
  {
    id: 'offline',
    title: 'Unavailable offline',
    subtitle: 'Needs a connection',
    icon: <BookOpen size={14} aria-hidden />,
    disabled: true,
    content: null,
  },
]

export function AccordionSpecimen() {
  return (
    <Accordion
      className="max-w-[300px] rounded-2xl bg-paper px-1 py-1 ring-1 ring-inset ring-line"
      items={accordionItems}
      type="single"
      defaultValue={['chapters']}
    />
  )
}

export function SliderSpecimen() {
  const [size, setSize] = useState(110)
  const [years, setYears] = useState<[number, number]>([1960, 1980])

  return (
    <div className="w-full max-w-[280px] space-y-5">
      <Slider
        label="Text size"
        min={80}
        max={140}
        step={5}
        value={size}
        onChange={setSize}
        formatValue={(value) => `${value}%`}
      />
      <RangeSlider
        label="Published"
        min={1950}
        max={1990}
        value={years}
        onChange={setYears}
        formatValue={(value) => String(value)}
      />
      <Slider label="Page margin" value={35} onChange={() => undefined} disabled />
    </div>
  )
}

export function ConfirmDialogSpecimen() {
  const [open, setOpen] = useState(false)
  const [removed, setRemoved] = useState(false)

  return (
    <div className="flex flex-col items-center gap-3">
      <Button
        variant="secondary"
        icon={<Trash2 size={14} aria-hidden />}
        onClick={() => setOpen(true)}
      >
        Remove book
      </Button>
      <p role="status" className="min-h-[1.4em] text-meta text-ink-muted">
        {removed ? '“Noon in Ashes” removed from this device.' : ''}
      </p>
      <ConfirmDialog
        open={open}
        title="Remove from library?"
        description="The book and its reading progress will be removed from this device."
        confirmLabel="Remove book"
        onConfirm={() => {
          setOpen(false)
          setRemoved(true)
        }}
        onClose={() => setOpen(false)}
      />
    </div>
  )
}

export function DrawerSpecimen() {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button variant="secondary" icon={<Menu size={14} aria-hidden />} onClick={() => setOpen(true)}>
        Open navigation
      </Button>
      <Drawer
        open={open}
        title="Library"
        description="Browse shelves and uploads."
        onClose={() => setOpen(false)}
      >
        <SidebarNav book={books[0]} className="h-full" />
      </Drawer>
    </>
  )
}

export function SpinnerSpecimen() {
  return (
    <div className="flex flex-col items-center gap-4">
      <div className="flex items-center gap-6">
        <Spinner label="Loading book" />
        <Spinner size="sm" label="Syncing progress" />
      </div>
      <div className="flex items-center gap-2 rounded-full bg-paper px-3 py-1.5 ring-1 ring-inset ring-line">
        <Spinner size="sm" label="Importing file" />
        <span className="text-meta text-ink-soft">Importing “Noon in Ashes.epub”…</span>
      </div>
    </div>
  )
}

export function ToastProviderSpecimen() {
  const { toast } = useToast()

  return (
    <div className="flex flex-col items-center gap-2">
      <Button
        icon={<Plus size={14} aria-hidden />}
        onClick={() =>
          toast({
            message: 'Added to shelf',
            action: {
              label: 'Undo',
              onClick: () => toast({ message: 'Undone', tone: 'info', duration: 3000 }),
            },
          })
        }
      >
        Show success toast
      </Button>
      <Button
        variant="secondary"
        onClick={() => toast({ message: 'Import failed', tone: 'danger', duration: 8000 })}
      >
        Show error toast
      </Button>
      <p className="mt-1 text-meta text-ink-muted">Hover or focus a toast to pause its timer.</p>
    </div>
  )
}
