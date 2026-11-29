import type {
  AnnotationColor,
  AnnotationKind,
  CreateAnnotationRequest,
  ReaderAnnotation,
  ReadingProgress,
  SaveProgressRequest,
  UpdateAnnotationRequest,
} from '../../shared/reader.ts'
import type { Db } from '../db.ts'

type ProgressRow = {
  book_id: number
  cfi: string
  fraction: number
  section: number
  updated_at: number
}

type AnnotationRow = {
  id: number
  book_id: number
  kind: AnnotationKind
  cfi: string
  excerpt: string | null
  note: string | null
  color: AnnotationColor
  created_at: number
  updated_at: number
}

function toProgress(row: ProgressRow): ReadingProgress {
  return {
    bookId: row.book_id,
    cfi: row.cfi,
    fraction: row.fraction,
    section: row.section,
    updatedAt: row.updated_at,
  }
}

function toAnnotation(row: AnnotationRow): ReaderAnnotation {
  return {
    id: row.id,
    bookId: row.book_id,
    kind: row.kind,
    cfi: row.cfi,
    excerpt: row.excerpt,
    note: row.note,
    color: row.color,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export function bookExists(db: Db, bookId: number): boolean {
  return Boolean(db.prepare('select 1 from book where id = ?').get(bookId))
}

export function getProgress(db: Db, bookId: number): ReadingProgress | null {
  const row = db
    .prepare('select book_id, cfi, fraction, section, updated_at from progress where book_id = ?')
    .get(bookId) as ProgressRow | undefined

  return row ? toProgress(row) : null
}

/** How far ahead of the server clock a client capture time may claim to be. */
const CAPTURE_SKEW_MS = 86_400_000

export type SavedProgress = {
  progress: ReadingProgress
  /** false when the write was refused because an older position arrived late. */
  applied: boolean
}

/**
 * Last write wins, but a write that was captured before the stored one is
 * refused, so a slow or retried PUT cannot resurrect an older position.
 * `updated_at` stays the server's clock; the client's capture time lives in
 * `captured_at`. The caller has already validated the CFI and the fraction.
 */
export function saveProgress(
  db: Db,
  bookId: number,
  input: SaveProgressRequest,
  now = Date.now(),
): SavedProgress | null {
  if (!bookExists(db, bookId)) return null

  /* clamping stops a client with a broken clock from freezing its own column */
  const capturedAt =
    input.updatedAt === undefined
      ? null
      : Math.max(0, Math.min(input.updatedAt, now + CAPTURE_SKEW_MS))

  const result = db
    .prepare(
      `insert into progress (book_id, cfi, fraction, section, updated_at, captured_at)
       values (?, ?, ?, ?, ?, ?)
       on conflict(book_id) do update set
         cfi = excluded.cfi,
         fraction = excluded.fraction,
         section = excluded.section,
         updated_at = excluded.updated_at,
         captured_at = excluded.captured_at
       where excluded.captured_at is null
          or progress.captured_at is null
          or excluded.captured_at > progress.captured_at`,
    )
    .run(bookId, input.cfi, input.fraction, input.section, now, capturedAt)

  /* the stored row, which is the input only when the write was applied */
  const progress = getProgress(db, bookId)
  return progress ? { progress, applied: result.changes > 0 } : null
}

export function listAnnotations(db: Db, bookId: number): ReaderAnnotation[] | null {
  if (!bookExists(db, bookId)) return null

  const rows = db
    .prepare(
      `select id, book_id, kind, cfi, excerpt, note, color, created_at, updated_at
         from annot
        where book_id = ?
        order by created_at desc, id desc`,
    )
    .all(bookId) as AnnotationRow[]

  return rows.map(toAnnotation)
}

export function createAnnotation(
  db: Db,
  bookId: number,
  input: CreateAnnotationRequest,
  now = Date.now(),
): ReaderAnnotation | null {
  if (!bookExists(db, bookId)) return null

  const result = db
    .prepare(
      `insert into annot (book_id, kind, cfi, excerpt, note, color, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      bookId,
      input.kind,
      input.cfi,
      input.excerpt ?? null,
      input.note ?? null,
      input.color ?? 'moss',
      now,
      now,
    )

  return getAnnotation(db, bookId, Number(result.lastInsertRowid))
}

function getAnnotation(db: Db, bookId: number, id: number): ReaderAnnotation | null {
  const row = db
    .prepare(
      `select id, book_id, kind, cfi, excerpt, note, color, created_at, updated_at
         from annot
        where id = ? and book_id = ?`,
    )
    .get(id, bookId) as AnnotationRow | undefined

  return row ? toAnnotation(row) : null
}

export function updateAnnotation(
  db: Db,
  bookId: number,
  id: number,
  patch: UpdateAnnotationRequest,
  now = Date.now(),
): ReaderAnnotation | null {
  if (!getAnnotation(db, bookId, id)) return null

  const assignments: string[] = []
  const values: unknown[] = []

  if (patch.note !== undefined) {
    assignments.push('note = ?')
    values.push(patch.note)
  }
  if (patch.color !== undefined) {
    assignments.push('color = ?')
    values.push(patch.color)
  }

  assignments.push('updated_at = ?')
  values.push(now)
  values.push(id, bookId)

  db.prepare(`update annot set ${assignments.join(', ')} where id = ? and book_id = ?`).run(
    ...values,
  )

  return getAnnotation(db, bookId, id)
}

export function deleteAnnotation(db: Db, bookId: number, id: number): boolean {
  const result = db.prepare('delete from annot where id = ? and book_id = ?').run(id, bookId)
  return result.changes > 0
}
