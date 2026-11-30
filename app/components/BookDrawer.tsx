import { BookOpen, Download, Pencil, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import type { BookSummary } from '../../shared/books.ts'
import { Alert } from '../../src/components/Alert'
import { Badge } from '../../src/components/Badge'
import { BookCover } from '../../src/components/BookCover'
import { Button } from '../../src/components/Button'
import { Drawer } from '../../src/components/Drawer'
import { FileBadge } from '../../src/components/FileBadge'
import { coverUrl } from '../lib/api'
import { shelfBook } from '../lib/covers'
import { formatBytes, formatDate } from '../lib/format'
import { useOffline } from '../lib/offline'

/** `save` reports a fraction; a whole number is all the button can show. */
function savingLabel(fraction: number): string {
  return `Saving… ${Math.min(99, Math.round(fraction * 100))}%`
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">{label}</dt>
      <dd className="min-w-0 text-right text-meta text-ink">{children}</dd>
    </div>
  )
}

export function BookDrawer({
  book,
  onClose,
  onRead,
  onEdit,
  onDelete,
}: {
  book: BookSummary | null
  onClose: () => void
  onRead: (book: BookSummary) => void
  onEdit: (book: BookSummary) => void
  onDelete: (book: BookSummary) => void
}) {
  const { online, saved, saving, available, save, remove } = useOffline()

  return (
    <Drawer
      open={Boolean(book)}
      title={book?.title ?? 'Book'}
      description={book ? book.authors.join(', ') || 'Unknown author' : undefined}
      onClose={onClose}
      side="end"
      footer={
        book && (
          <div className="flex items-center justify-between gap-2">
            <Button
              variant="quiet"
              icon={<Trash2 size={14} strokeWidth={1.8} aria-hidden />}
              onClick={() => onDelete(book)}
            >
              Delete
            </Button>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                icon={<Pencil size={14} strokeWidth={1.8} aria-hidden />}
                onClick={() => onEdit(book)}
              >
                Edit
              </Button>
              <Button
                icon={<BookOpen size={14} strokeWidth={1.8} aria-hidden />}
                onClick={() => onRead(book)}
              >
                Read
              </Button>
            </div>
          </div>
        )
      }
    >
      {book && (
        <div className="space-y-5 p-1">
          <div className="flex gap-4">
            <div className="w-28 shrink-0">
              <BookCover
                book={shelfBook(book)}
                coverSrc={book.hasCover ? coverUrl(book.id) : undefined}
              />
            </div>
            <dl className="min-w-0 flex-1 space-y-2.5">
              <Row label="Format">
                <FileBadge format={book.format} size="sm" />
              </Row>
              <Row label="Size">{formatBytes(book.size)}</Row>
              <Row label="Added">{formatDate(book.addedAt)}</Row>
              <Row label="Offline">
                {saved.has(book.id) ? (
                  <Badge tone="accent" dot>
                    Saved on this device
                  </Badge>
                ) : (
                  <span className="text-meta text-ink-muted">Not saved</span>
                )}
              </Row>
            </dl>
          </div>

          {book.needsReview && (
            <Alert tone="warning" title="Metadata is incomplete">
              The file did not carry a title or an author. Edit the details so the shelf stays
              searchable.
            </Alert>
          )}

          <div>
            <p className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">
              Subjects
            </p>
            {book.subjects.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {book.subjects.map((subject) => (
                  <Badge key={subject} tone="neutral">
                    {subject}
                  </Badge>
                ))}
              </div>
            ) : (
              <p className="mt-1 text-meta text-ink-muted">None imported.</p>
            )}
          </div>

          {/* Explicit per book, never automatic: the library is far larger than
              any device's quota (ADR-0012, ADR-0031). */}
          <div className="rounded-xl bg-shell p-3.5 ring-1 ring-inset ring-line">
            <p className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">
              Offline reading
            </p>
            {saved.has(book.id) ? (
              <div className="mt-2 flex items-center justify-between gap-3">
                <p className="text-meta text-ink-soft">
                  The file is on this device ({formatBytes(book.size)}). It opens with the network
                  off.
                </p>
                <Button
                  variant="quiet"
                  icon={<Trash2 size={14} strokeWidth={1.8} aria-hidden />}
                  onClick={() => void remove(book.id)}
                >
                  Remove
                </Button>
              </div>
            ) : (
              <div className="mt-2 flex items-center justify-between gap-3">
                <p className="text-meta text-ink-soft">
                  {available
                    ? 'Download it to this device to read it without a connection.'
                    : 'This browser cannot keep books on the device.'}
                </p>
                <Button
                  variant="secondary"
                  disabled={!available || !online || saving !== null}
                  icon={<Download size={14} strokeWidth={1.8} aria-hidden />}
                  onClick={() => void save(book)}
                >
                  {saving?.id === book.id ? savingLabel(saving.fraction) : 'Save'}
                </Button>
              </div>
            )}
          </div>
        </div>
      )}
    </Drawer>
  )
}
