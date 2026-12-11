import { BookOpen, Pencil, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { genreLabel, type BookSummary } from '../../shared/books.ts'
import { Alert } from '../../src/components/Alert'
import { Badge } from '../../src/components/Badge'
import { BookCover } from '../../src/components/BookCover'
import { Button } from '../../src/components/Button'
import { Drawer } from '../../src/components/Drawer'
import { FileBadge } from '../../src/components/FileBadge'
import { coverSrcSet, coverUrl } from '../lib/api'
import { shelfBook } from '../lib/covers'
import { formatBytes, formatDate } from '../lib/format'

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
            {/* 128 CSS px: the jacket a detail panel draws, on the same ladder as
                the shelf's (ADR-0053) */}
            <div className="w-32 shrink-0">
              <BookCover
                book={shelfBook(book)}
                coverSrc={book.hasCover ? coverUrl(book.id, book.coverVersion) : undefined}
                coverSrcSet={
                  book.hasCover ? coverSrcSet(book.id, book.coverVersion) : undefined
                }
                coverSizes="128px"
              />
            </div>
            <dl className="min-w-0 flex-1 space-y-2.5">
              <Row label="Format">
                <FileBadge format={book.format} size="sm" />
              </Row>
              <Row label="Size">{formatBytes(book.size)}</Row>
              <Row label="Added">{formatDate(book.addedAt)}</Row>
            </dl>
          </div>

          {book.needsReview && (
            <Alert tone="warning" title="Metadata is incomplete">
              The file did not carry a title or an author. Edit the details so the shelf stays
              searchable.
            </Alert>
          )}

          {/* Genres arrive in `GENRES` order from the catalogue (the repository
              sorts them), so they are mapped as they come: no second sort here. */}
          <div>
            <p className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">
              Genre
            </p>
            {book.genres && book.genres.length > 0 ? (
              <>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {book.genres.map((genre) => (
                    <Badge key={genre} tone="neutral">
                      {genreLabel(genre)}
                    </Badge>
                  ))}
                </div>
                <p className="mt-2 text-meta text-ink-muted">
                  Suggested by the file's subjects, or picked by you. The subjects below stay as
                  the file wrote them.
                </p>
              </>
            ) : (
              <p className="mt-1 text-meta text-ink-muted">No genre yet.</p>
            )}
          </div>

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

        </div>
      )}
    </Drawer>
  )
}
