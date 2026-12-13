import { randomUUID } from 'node:crypto'
import type {
  AnnotationColor,
  AnnotationKind,
  CreateAnnotationRequest,
  PositionDialect,
  ReaderAnnotation,
  ReadingProgress,
  SaveProgressRequest,
  UpdateAnnotationRequest,
} from '../../shared/reader.ts'
import type { Db } from '../db.ts'

type ProgressRow = {
  book_id: number
  cfi: string
  dialect: PositionDialect
  fraction: number
  section: number
  href: string | null
  chapter_fraction: number | null
  updated_at: number
  captured_at: number | null
}

type AnnotationRow = {
  id: string
  book_id: number
  kind: AnnotationKind
  cfi: string
  dialect: PositionDialect
  excerpt: string | null
  note: string | null
  color: AnnotationColor
  created_at: number
  updated_at: number
  captured_at: number | null
  deleted_at: number | null
}

/** Every column a live row is built from; `deleted_at` is read beside them. */
const ANNOTATION_COLUMNS =
  'id, book_id, kind, cfi, dialect, excerpt, note, color, created_at, updated_at, captured_at, deleted_at'

function toProgress(row: ProgressRow): ReadingProgress {
  return {
    bookId: row.book_id,
    cfi: row.cfi,
    dialect: row.dialect,
    fraction: row.fraction,
    section: row.section,
    /* only a row that names a chapter carries the field: an absent href is not
     * an empty one, and a reader treats absence as "use the ordinal" (ADR-0087) */
    ...(row.href !== null ? { href: row.href } : {}),
    /* the same for the place inside that chapter: NULL is "this writer measured
     * none", not zero — a zero is the chapter's first page and would be believed
     * (ADR-0089) */
    ...(row.chapter_fraction !== null ? { chapterFraction: row.chapter_fraction } : {}),
    updatedAt: row.updated_at,
    ...(row.captured_at !== null ? { capturedAt: row.captured_at } : {}),
  }
}

function toAnnotation(row: AnnotationRow): ReaderAnnotation {
  return {
    id: row.id,
    bookId: row.book_id,
    kind: row.kind,
    cfi: row.cfi,
    dialect: row.dialect,
    excerpt: row.excerpt,
    note: row.note,
    color: row.color,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    /* only a row written with a capture carries one: an older row has none, and
     * a client treats absence as "cannot order me", not as zero */
    ...(row.captured_at !== null ? { capturedAt: row.captured_at } : {}),
  }
}

export function bookExists(db: Db, bookId: number): boolean {
  return Boolean(db.prepare('select 1 from book where id = ?').get(bookId))
}

export function getProgress(db: Db, bookId: number): ReadingProgress | null {
  const row = db
    .prepare(
      'select book_id, cfi, dialect, fraction, section, href, chapter_fraction, updated_at, captured_at from progress where book_id = ?',
    )
    .get(bookId) as ProgressRow | undefined

  return row ? toProgress(row) : null
}

/** How far ahead of the server clock a client capture time may claim to be. */
const CAPTURE_SKEW_MS = 86_400_000

/** A client capture time, clamped so a broken clock cannot claim the future. */
function captureTime(value: number | undefined, now: number): number | null {
  /* NaN would bind as NULL and break the `not null` column it feeds */
  if (value === undefined || !Number.isFinite(value)) return null
  return Math.max(0, Math.min(value, now + CAPTURE_SKEW_MS))
}

/**
 * Whether the clamp left a capture untouched: the client's own stamp, the only
 * kind that can be ordered against a stored one. A clamped capture is a bound —
 * "at least now + the skew" — and the `now` in it rises, so it dates nothing
 * (ADR-0082).
 */
function insideSkew(value: number | undefined, now: number): boolean {
  return value !== undefined && Number.isFinite(value) && value <= now + CAPTURE_SKEW_MS
}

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
  const capturedAt = captureTime(input.updatedAt, now)

  const result = db
    .prepare(
      `insert into progress (book_id, cfi, dialect, fraction, section, href, chapter_fraction, updated_at, captured_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?)
       on conflict(book_id) do update set
         cfi = excluded.cfi,
         dialect = excluded.dialect,
         fraction = excluded.fraction,
         section = excluded.section,
         href = excluded.href,
         chapter_fraction = excluded.chapter_fraction,
         updated_at = excluded.updated_at,
         captured_at = excluded.captured_at
       where excluded.captured_at is null
          or progress.captured_at is null
          or excluded.captured_at > progress.captured_at`,
    )
    /* an omitted dialect is a CFI: that is what every client before the
     * column existed wrote, and what the column's default says too. An omitted
     * href writes NULL — which is how an old client's winning write clears a
     * stale one instead of leaving it naming a chapter the row left (ADR-0087).
     * `chapterFraction` follows the same rule: a win that carries none clears a
     * stale place rather than keeping a page this position no longer sits on
     * (ADR-0089) */
    .run(
      bookId,
      input.cfi,
      input.dialect ?? 'cfi',
      input.fraction,
      input.section,
      input.href ?? null,
      input.chapterFraction ?? null,
      now,
      capturedAt,
    )

  /* the stored row, which is the input only when the write was applied */
  const progress = getProgress(db, bookId)
  return progress ? { progress, applied: result.changes > 0 } : null
}

/** The drawer's page and the reader's first paint: small enough to bound one answer. */
export const ANNOTATION_PAGE_SIZE = 200
/** A device replaying a queue cannot ask for more than this in one request. */
export const ANNOTATION_PAGE_SIZE_MAX = 500

/**
 * Where a page ended: the pair the order is defined by. The tiebreaker is the
 * annotation's own id — a client-minted v4 UUID, immutable and unique — not the
 * rowid, which `VACUUM` may renumber under a cursor that is still out.
 */
export type AnnotationCursor = { bookId: number; createdAt: number; id: string }

const ANNOTATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * Opaque on purpose, and the same shape as the shelf's: the order it points
 * into is the server's business (ADR-0039, ADR-0047). The book travels in it so
 * a cursor cannot page a book it was not minted for.
 */
export function encodeAnnotationCursor(cursor: AnnotationCursor): string {
  return Buffer.from(`${cursor.bookId}:${cursor.createdAt}:${cursor.id}`, 'utf8').toString('base64url')
}

export function decodeAnnotationCursor(value: string): AnnotationCursor | null {
  const match = /^(\d{1,15}):(\d{1,16}):([0-9a-f-]{36})$/.exec(
    Buffer.from(value, 'base64url').toString('utf8'),
  )
  if (!match) return null

  const bookId = Number(match[1])
  const createdAt = Number(match[2])
  const id = match[3]
  if (!Number.isSafeInteger(bookId) || bookId < 1 || !Number.isSafeInteger(createdAt)) return null
  if (!ANNOTATION_ID.test(id)) return null

  return { bookId, createdAt, id }
}

export function annotationPageSize(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return ANNOTATION_PAGE_SIZE
  return Math.min(ANNOTATION_PAGE_SIZE_MAX, Math.max(1, Math.trunc(limit)))
}

export type AnnotationPage = {
  annotations: ReaderAnnotation[]
  nextCursor: string | null
}

/**
 * One page of a book's annotations, newest first. The cursor is a keyset over
 * `(created_at, id)` — the same pair the order uses, because two annotations can
 * share a capture time and a page boundary must not duplicate or skip one — and
 * the comparison is a row value, which is what lets `annot_live` seek instead of
 * scanning from the top: measured at 0.15 ms for the first page and for one
 * nine thousand rows in (migration 12, ADR-0047).
 */
export function listAnnotations(
  db: Db,
  bookId: number,
  options: { limit?: number; after?: AnnotationCursor | null } = {},
): AnnotationPage | null {
  if (!bookExists(db, bookId)) return null

  const limit = annotationPageSize(options.limit)
  const after = options.after ?? null
  const keyset = after ? 'and (created_at, id) < (?, ?)' : ''
  const values = after ? [bookId, after.createdAt, after.id] : [bookId]

  /* a tombstone is not an annotation: it is the record that one is gone
   * (ADR-0040), and nothing on the wire ever sees it. One row beyond the page
   * answers "is there another" without a second count. */
  const rows = db
    .prepare(
      `select ${ANNOTATION_COLUMNS}
         from annot
        where book_id = ? and deleted_at is null ${keyset}
        order by created_at desc, id desc
        limit ?`,
    )
    .all(...values, limit + 1) as AnnotationRow[]

  const hasMore = rows.length > limit
  const pageRows = hasMore ? rows.slice(0, limit) : rows
  const last = pageRows.at(-1)

  return {
    annotations: pageRows.map(toAnnotation),
    nextCursor:
      hasMore && last
        ? encodeAnnotationCursor({ bookId, createdAt: last.created_at, id: last.id })
        : null,
  }
}

export type CreatedAnnotation =
  | {
      /**
       * `created` for a first insert — and for a revival, which wrote the row
       * rather than merely re-sending it — `replayed` for a resend.
       */
      outcome: 'created' | 'replayed'
      annotation: ReaderAnnotation
    }
  /** a tombstone is newer than the create: the id stays deleted. */
  | { outcome: 'deleted' }

/**
 * The id arrives from the client, because the annotation may have been made
 * with no network (ADR-0037). A replay therefore conflicts on the primary key
 * and does nothing: the row keeps whatever a later edit wrote to it, and a
 * flush that ran twice cannot produce two highlights. The caller has already
 * validated the CFI and the shape of the id.
 *
 * A deleted id is the third case (ADR-0040): the tombstone keeps the row, so a
 * replay from a device whose create was queued has something to conflict with
 * instead of resurrecting what the owner deleted. Only a create captured after
 * the delete revives it — a replay is older by construction — and only a
 * capture the clamp did not touch can date one: a clamped stamp is a bound
 * that rises with the server clock, so it proves nothing (ADR-0082).
 */
export function createAnnotation(
  db: Db,
  bookId: number,
  input: CreateAnnotationRequest,
  now = Date.now(),
): CreatedAnnotation | null {
  if (!bookExists(db, bookId)) return null

  const id = input.id ?? randomUUID()
  /* the client's creation time, so a highlight made offline is not dated the
   * day it synced; absent (an older shell) means now */
  const captured = captureTime(input.createdAt, now)
  const createdAt = captured ?? now
  /* The clamp is spent here, at the first insert: a replay of this create
   * writes nothing, so the row keeps the stamp it was given. Only a capture the
   * clamp did not touch may be compared with a tombstone — a clamped one is
   * re-derived from a later `now` on every retry, so it would read as newer than
   * the tombstone its own create was floored against (ADR-0082). */
  const proven = insideSkew(input.createdAt, now) ? 1 : 0

  const result = db
    .prepare(
      `insert into annot
         (id, book_id, kind, cfi, dialect, excerpt, note, color, created_at, updated_at,
          captured_at, deleted_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, null)
       on conflict(id) do update set
         kind = excluded.kind,
         cfi = excluded.cfi,
         dialect = excluded.dialect,
         excerpt = excluded.excerpt,
         note = excluded.note,
         color = excluded.color,
         created_at = excluded.created_at,
         updated_at = excluded.updated_at,
         captured_at = excluded.captured_at,
         deleted_at = null
       where annot.deleted_at is not null
         and annot.book_id = excluded.book_id
         and excluded.created_at > annot.deleted_at
         /* a create that carries no capture time was stamped with the server's
          * clock, so it cannot prove it is newer than the delete: it does not
          * revive. Only the queue replays an id, and it always carries one. */
         and ? is not null
         /* and neither can one the clamp touched: comparing two bounds that
          * each rise with the server clock revives on any retry (ADR-0082) */
         and ? = 1`,
    )
    .run(
      id,
      bookId,
      input.kind,
      input.cfi,
      /* omitted means CFI, as everywhere else; a replay of a live row does
       * not reach the update below, so the stored dialect stands */
      input.dialect ?? 'cfi',
      input.excerpt ?? null,
      input.note ?? null,
      input.color ?? 'moss',
      createdAt,
      now,
      /* the create's content capture, so a note written into the POST body is
       * not overwritten by an edit captured before it (ADR-0078); absent stays
       * absent, because comparing a client clock against a server stamp is the
       * failure ADR-0023 was written to avoid */
      captured,
      captured,
      proven,
    )

  const row = readAnnotation(db, bookId, id)
  /* no row for this book: another book holds the id, which is a 404, not a move */
  if (!row) return null
  if (row.deleted_at !== null) return { outcome: 'deleted' }

  return { outcome: result.changes > 0 ? 'created' : 'replayed', annotation: toAnnotation(row) }
}

function readAnnotation(db: Db, bookId: number, id: string): AnnotationRow | null {
  const row = db
    .prepare(`select ${ANNOTATION_COLUMNS} from annot where id = ? and book_id = ?`)
    .get(id, bookId) as AnnotationRow | undefined

  return row ?? null
}

/** A tombstone is not an annotation: every read of the resource skips it. */
function getAnnotation(db: Db, bookId: number, id: string): ReaderAnnotation | null {
  const row = readAnnotation(db, bookId, id)
  return row && row.deleted_at === null ? toAnnotation(row) : null
}

export type UpdatedAnnotation = {
  annotation: ReaderAnnotation
  /** false when the patch was captured before the row's content: it stands. */
  applied: boolean
}

/**
 * An edit is a capture-ordered write, like a position and a create (ADR-0078).
 * `updated_at` stays the server's clock; the writer's capture lives in
 * `captured_at`, and a patch that arrives after one captured later is refused
 * with the stored row instead of overwriting it. The row's note and its colour
 * share that one capture: they are one content edit, not two fields that can
 * win separately (ADR-0040 rejects per-field last-writer-wins).
 *
 * A patch may also name the row version it was written against (`baseUpdatedAt`,
 * the `updatedAt` its editor read). A capture dates the save, so an editor left
 * open for an hour saves with an hour-later capture and would outrank an edit
 * made while it sat there; a base older than the stored row is that draft, and
 * it is refused the same way — the stored row answers and nothing is written.
 * Both guards are one statement on purpose: a patch either lands whole or
 * changes no column, timestamp included.
 */
export function updateAnnotation(
  db: Db,
  bookId: number,
  id: string,
  patch: UpdateAnnotationRequest,
  now = Date.now(),
): UpdatedAnnotation | null {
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

  const capturedAt = captureTime(patch.updatedAt, now)
  /* A row version is the server's own clock, not a client capture: it is
   * compared verbatim (an absent or unusable base means an older client, which
   * keeps last-write-wins) and is never clamped against the skew. */
  const base =
    patch.baseUpdatedAt === undefined || !Number.isFinite(patch.baseUpdatedAt)
      ? null
      : Math.max(0, patch.baseUpdatedAt)

  /* `coalesce`, not `= ?`: an uncaptured patch has no age to record, and
   * writing NULL would drop the stamp the row already carries and re-open it to
   * any queued capture (ADR-0078). The content keeps its old age instead. */
  assignments.push('updated_at = ?', 'captured_at = coalesce(?, captured_at)')
  values.push(now, capturedAt)
  values.push(id, bookId, capturedAt, capturedAt, base, base)

  const result = db
    .prepare(
      `update annot set ${assignments.join(', ')}
        where id = ? and book_id = ?
          and (? is null or captured_at is null or ? > captured_at)
          and (? is null or updated_at <= ?)`,
    )
    .run(...values)

  const row = getAnnotation(db, bookId, id)
  return row ? { annotation: row, applied: result.changes > 0 } : null
}

export type DeletedAnnotation = {
  /** The capture time the tombstone carries: the newer of the two, once replayed. */
  deletedAt: number
  /** false when the id was already a tombstone: a replayed delete is not an error. */
  removed: boolean
}

/**
 * A delete keeps the row and stamps `deleted_at` instead of removing it
 * (ADR-0040): the id has to stay behind, or a queued create from another
 * device would insert it again and the annotation the owner deleted would come
 * back. `deletedAt` is the client's capture of the delete, clamped like every
 * other capture time, and a replay only ever moves the tombstone forward.
 *
 * The stamp is also floored at `created_at + 1`, because the ordering is the
 * repository's to own: a row can be dated in the future (a create with a clock
 * ahead, up to the skew), so a delete captured "now" would otherwise store
 * `deleted_at < created_at` and the create gate would revive it on replay.
 */
export function deleteAnnotation(
  db: Db,
  bookId: number,
  id: string,
  deletedAt?: number,
  now = Date.now(),
): DeletedAnnotation | null {
  const row = readAnnotation(db, bookId, id)
  if (!row) return null

  /* a tombstone always postdates the row it hides (ADR-0040): for a create the
   * clamp trusted, that floor is what guarantees the create gate refuses a
   * replay of the row's own create; for a clamped one the gate's `proven`
   * conjunct is (ADR-0082) */
  const at = Math.max(captureTime(deletedAt, now) ?? now, row.created_at + 1)

  if (row.deleted_at !== null) {
    /* the same delete sent twice: a newer capture extends the veto, an older
     * one does not shorten it */
    if (at > row.deleted_at) {
      db.prepare('update annot set deleted_at = ? where id = ? and book_id = ?').run(
        at,
        id,
        bookId,
      )
      return { deletedAt: at, removed: false }
    }
    return { deletedAt: row.deleted_at, removed: false }
  }

  db.prepare('update annot set deleted_at = ? where id = ? and book_id = ?').run(at, id, bookId)
  return { deletedAt: at, removed: true }
}
