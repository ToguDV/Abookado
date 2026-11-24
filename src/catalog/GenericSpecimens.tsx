import { Bookmark, Download, FolderPlus, Mail, MoreHorizontal, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Alert } from '../components/Alert'
import { Badge } from '../components/Badge'
import { Button, IconButton } from '../components/Button'
import { Card } from '../components/Card'
import { Checkbox } from '../components/Checkbox'
import { Dialog } from '../components/Dialog'
import { Divider } from '../components/Divider'
import { DropdownMenu } from '../components/DropdownMenu'
import { Kbd } from '../components/Kbd'
import { ProgressBar } from '../components/Progress'
import { RadioGroup } from '../components/RadioGroup'
import { Select } from '../components/Select'
import { Skeleton } from '../components/Skeleton'
import { Switch } from '../components/Switch'
import { TextField } from '../components/TextField'
import { Textarea } from '../components/Textarea'
import { Tooltip } from '../components/Tooltip'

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
          <span className="text-[12px] text-ink-soft">{row.label}</span>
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
      <div className="flex h-8 items-center justify-center gap-3 text-[12px] text-ink-soft">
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
          <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-ink-muted">62% read</span>
          <Button variant="quiet" className="h-7 px-2 text-[11px]">
            Resume
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        <p className="text-[11px] text-ink-muted">Leon Vasari · 1971 · EPUB</p>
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
          <Button variant="secondary" className="h-7 px-2.5 text-[11px]">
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
          className="font-mono text-[9px] uppercase tracking-[0.14em] text-ink-muted transition-colors duration-300 hover:text-accent"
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
    <div
      role="status"
      aria-label="Loading book"
      className="flex w-full max-w-[340px] items-center gap-4"
    >
      <Skeleton variant="cover" className="w-16 shrink-0" />
      <div className="flex-1 space-y-2.5">
        <Skeleton />
        <Skeleton className="w-3/4" />
        <Skeleton className="h-2 w-1/3" />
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
      <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-muted">Noon in Ashes</span>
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
