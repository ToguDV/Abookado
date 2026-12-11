import { ArrowRight, Bookmark, Highlighter, Pencil, StickyNote, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { cn } from '../lib/cn'
import { Badge } from './Badge'
import { IconButton } from './Button'
import { ConfirmDialog } from './ConfirmDialog'
import { EmptyState } from './EmptyState'
import { FilterChips } from './FilterChips'

export type AnnotationKind = 'bookmark' | 'highlight' | 'note'
export type AnnotationColor = 'moss' | 'sage' | 'sand' | 'opal'

export type Annotation = {
  id: string
  kind: AnnotationKind
  page: number
  /** Format-specific label, e.g. `Ch. 3`; falls back to `p. {page}`. */
  location?: string
  excerpt?: string
  note?: string
  color?: AnnotationColor
  createdAt: string
  /**
   * Where the row was made, when it was not this reader (an Android locator
   * listed here but not painted). The card says so instead of offering a
   * “Go to page” that could not land on the passage.
   */
  origin?: string
  /** Defaults to true; a locator without a usable target says so. */
  jumpable?: boolean
  /**
   * Made on this device and not in the library yet. The card says so instead
   * of pretending; editing waits for the sync, deleting only drops the queue.
   */
  pending?: boolean
}

const kinds: Record<AnnotationKind, { label: string; icon: typeof Bookmark }> = {
  bookmark: { label: 'Bookmark', icon: Bookmark },
  highlight: { label: 'Highlight', icon: Highlighter },
  note: { label: 'Note', icon: StickyNote },
}

const colorTabs: Record<AnnotationColor, string> = {
  moss: 'bg-axolotl',
  sage: 'bg-morning',
  sand: 'bg-vanilla',
  opal: 'bg-opal',
}

/**
 * One annotation. The colour is never the only signal: every card carries an
 * icon, the kind label and a text excerpt. Deleting asks for confirmation.
 */
export function AnnotationCard({
  annotation,
  onJump,
  onEdit,
  onDelete,
  className,
}: {
  annotation: Annotation
  onJump?: (annotation: Annotation) => void
  onEdit?: (annotation: Annotation) => void
  onDelete?: (annotation: Annotation) => void
  className?: string
}) {
  const [confirming, setConfirming] = useState(false)
  const { label, icon: Icon } = kinds[annotation.kind]
  const color = annotation.color ?? 'moss'

  return (
    <article
      className={cn(
        'relative overflow-hidden rounded-xl bg-paper p-3 pl-4 ring-1 ring-inset ring-line/80',
        className,
      )}
    >
      <span aria-hidden className={cn('absolute inset-y-0 left-0 w-1', colorTabs[color])} />

      <header className="flex items-start justify-between gap-2">
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Icon size={13} aria-hidden className="shrink-0 text-ink-muted" />
          <span className="font-mono text-eyebrow uppercase tracking-widest text-ink-muted">{label}</span>
          <span className="font-mono text-eyebrow tabular-nums text-ink-muted">
            {annotation.location ?? `p. ${annotation.page}`}
          </span>
          {annotation.pending && (
            <Badge tone="warning" size="sm">
              Not synced
            </Badge>
          )}
          {annotation.origin && (
            <Badge tone="neutral" size="sm">
              {annotation.origin}
            </Badge>
          )}
        </span>
        <span className="shrink-0 font-mono text-eyebrow text-ink-muted">{annotation.createdAt}</span>
      </header>

      {annotation.excerpt && (
        <p className="mt-2 line-clamp-3 font-display text-meta leading-body text-ink">
          “{annotation.excerpt}”
        </p>
      )}

      {annotation.note && (
        <p className="mt-2 whitespace-pre-line rounded-lg bg-shell px-2.5 py-2 text-meta leading-body text-ink-soft">
          {annotation.note}
        </p>
      )}

      <footer className="mt-2.5 flex items-center justify-between gap-2">
        {annotation.jumpable === false ? (
          <span className="font-mono text-eyebrow uppercase tracking-widest text-ink-muted">
            {annotation.origin ?? 'Not jumpable'}
          </span>
        ) : (
          <button
            type="button"
            onClick={() => onJump?.(annotation)}
            className="inline-flex h-7 items-center gap-1 rounded-full px-1.5 text-meta text-ink-soft transition-colors duration-base hover:bg-wash hover:text-accent"
          >
            Go to page
            <ArrowRight size={12} aria-hidden />
          </button>
        )}

        <span className="flex items-center gap-0.5">
          {onEdit && !annotation.pending && annotation.kind !== 'bookmark' && (
            <IconButton label="Edit annotation" size="sm" onClick={() => onEdit(annotation)}>
              <Pencil size={13} aria-hidden />
            </IconButton>
          )}
          {onDelete && (
            <IconButton
              label="Delete annotation"
              size="sm"
              onClick={() => setConfirming(true)}
              className="hover:text-danger"
            >
              <Trash2 size={13} aria-hidden />
            </IconButton>
          )}
        </span>
      </footer>

      <ConfirmDialog
        open={confirming}
        title="Delete this annotation?"
        description="The highlight and its note will be removed from this book."
        confirmLabel="Delete annotation"
        onConfirm={() => {
          setConfirming(false)
          onDelete?.(annotation)
        }}
        onClose={() => setConfirming(false)}
      />
    </article>
  )
}

const filters = [
  { value: 'all', label: 'All' },
  { value: 'bookmark', label: 'Bookmarks' },
  { value: 'highlight', label: 'Highlights' },
  { value: 'note', label: 'Notes' },
]

/**
 * List of bookmarks, highlights and notes with a kind filter and an empty
 * state per kind.
 */
export function AnnotationsPanel({
  annotations,
  filter: filterProp,
  onFilter,
  onJump,
  onEdit,
  onDelete,
  title = 'Annotations',
  emptyDescription = 'Select a passage to add a highlight or a note.',
  className,
}: {
  annotations: Annotation[]
  filter?: string
  onFilter?: (filter: string) => void
  onJump?: (annotation: Annotation) => void
  onEdit?: (annotation: Annotation) => void
  onDelete?: (annotation: Annotation) => void
  title?: string
  emptyDescription?: string
  className?: string
}) {
  const [internalFilter, setInternalFilter] = useState('all')
  const filter = filterProp ?? internalFilter

  const items = filters.map((item) => {
    const count =
      item.value === 'all'
        ? annotations.length
        : annotations.filter((annotation) => annotation.kind === item.value).length
    return { ...item, label: `${item.label} ${count}` }
  })

  const visible =
    filter === 'all' ? annotations : annotations.filter((annotation) => annotation.kind === filter)

  return (
    <section
      aria-label={title}
      className={cn('w-full rounded-2xl bg-shell/70 p-3 ring-1 ring-inset ring-line/70', className)}
    >
      <header className="flex items-baseline justify-between gap-3 px-0.5">
        <h3 className="font-display text-lead tracking-snug text-ink">{title}</h3>
        <span className="font-mono text-eyebrow uppercase tracking-widest text-ink-muted">
          {visible.length}
        </span>
      </header>

      <FilterChips
        className="mt-2.5"
        items={items}
        value={filter}
        onChange={(next) => {
          if (filterProp === undefined) setInternalFilter(next)
          onFilter?.(next)
        }}
      />

      <div className="mt-3 space-y-2">
        {visible.length === 0 ? (
          <EmptyState
            compact
            showUpload={false}
            icon={<Bookmark size={16} aria-hidden />}
            title={filter === 'all' ? 'No annotations yet' : `No ${filter}s yet`}
            description={emptyDescription}
          />
        ) : (
          visible.map((annotation) => (
            <AnnotationCard
              key={annotation.id}
              annotation={annotation}
              onJump={onJump}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          ))
        )}
      </div>
    </section>
  )
}
