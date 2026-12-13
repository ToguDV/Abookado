/*
 * The on-device database: one SQLite file, migrated idempotently on open.
 *
 * This is the Android counterpart of the web client's three homes
 * (ADR-0031): the bytes are files, everything else is a row here.
 *
 * - `saved_book` — a book the owner asked to keep on this phone, and where
 *   its bytes live. Deleting the row and the file is `remove`.
 * - `catalogue` — the last catalogue JSON this phone saw, merged by id.
 * - `position` — the last reading position per book. `capture` doubles as
 *   the exposed `updatedAt`: for an optimistic local write it is the
 *   client's capture time, for a server row it is the server's clock.
 *   `href` is the chapter's resource as the writer had it, so a row adopted
 *   from the library keeps the chapter it names, and `chapter_fraction` the
 *   place inside that chapter, which is the only page scale the two engines
 *   share (ADR-0087, ADR-0089).
 * - `annotation` — every annotation row this phone knows. `pending` marks a
 *   create the server has not accepted yet; a `deleted_at` stamp would be a
 *   tombstone rows this phone has not been told about, kept for symmetry
 *   with the server (local deletes remove the row and queue instead).
 * - `queue_progress` / `queue_create` / `queue_delete` — the writes that
 *   could not reach the server yet, one entry per book for progress and one
 *   per annotation id for the others. `capture` is the client capture time
 *   the server orders writes by (ADR-0023, ADR-0040). `queue_create.live`
 *   marks a create the library already holds: that entry replays as a patch,
 *   because a second create would answer with the stored copy (ADR-0073).
 * - `meta` — the one key/value row this store needs: `origin`, the address of
 *   the server whose book ids and queues these rows carry. Without it the
 *   store cannot tell its own library from another one with the same ids
 *   (ADR-0079).
 *
 * No foreign keys tie these together on purpose: a position, an annotation
 * or a queued write can legitimately exist for a book that is not saved
 * and whose catalogue copy was pruned. `foreign_keys` is still switched on,
 * so a constraint added later is enforced from the first migration.
 */
import type { SQLiteDatabase } from 'expo-sqlite'

export const DATABASE_NAME = 'library.db'

/* Every statement is `IF NOT EXISTS`, so opening a migrated database and
 * opening a brand-new one run exactly the same SQL. */
const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS saved_book (
     book_id INTEGER PRIMARY KEY,
     saved_at INTEGER NOT NULL,
     path TEXT NOT NULL,
     size INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS catalogue (
     book_id INTEGER PRIMARY KEY,
     json TEXT NOT NULL,
     added_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS catalogue_added_idx
     ON catalogue (added_at DESC, book_id DESC)`,
  `CREATE TABLE IF NOT EXISTS position (
     book_id INTEGER PRIMARY KEY,
     cfi TEXT NOT NULL,
     dialect TEXT,
     fraction REAL NOT NULL,
     section INTEGER NOT NULL,
     href TEXT,
     capture INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS annotation (
     book_id INTEGER NOT NULL,
     id TEXT NOT NULL,
     json TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     pending INTEGER NOT NULL DEFAULT 0,
     deleted_at INTEGER,
     PRIMARY KEY (book_id, id)
   )`,
  `CREATE INDEX IF NOT EXISTS annotation_book_idx
     ON annotation (book_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS queue_progress (
     book_id INTEGER PRIMARY KEY,
     json TEXT NOT NULL,
     capture INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS queue_create (
     id TEXT PRIMARY KEY,
     book_id INTEGER NOT NULL,
     json TEXT NOT NULL,
     capture INTEGER NOT NULL,
     live INTEGER NOT NULL DEFAULT 0
   )`,
  `CREATE INDEX IF NOT EXISTS queue_create_book_idx
     ON queue_create (book_id, capture)`,
  `CREATE TABLE IF NOT EXISTS queue_delete (
     book_id INTEGER NOT NULL,
     id TEXT NOT NULL,
     deleted_at INTEGER NOT NULL,
     PRIMARY KEY (book_id, id)
   )`,
  /* Schema 3 (ADR-0079): the server this store's rows belong to. `CREATE TABLE
   * IF NOT EXISTS` makes it a no-op on a database that already has it. */
  `CREATE TABLE IF NOT EXISTS meta (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`,
] as const

/**
 * Switches on WAL and foreign-key enforcement, then creates whatever is
 * missing. Safe to run on every open: the statements are all idempotent,
 * and a column added after this file first shipped is added where it is
 * missing rather than assumed.
 */
export async function migrate(db: SQLiteDatabase): Promise<void> {
  await db.execAsync('PRAGMA journal_mode=WAL;')
  await db.execAsync('PRAGMA foreign_keys=ON;')
  for (const statement of STATEMENTS) {
    await db.execAsync(statement)
  }
  /* Schema 2 (ADR-0073): a create the library accepted replays as a patch, so
   * the entry remembers that the row is live. `CREATE TABLE IF NOT EXISTS`
   * leaves a database created before this column without it. */
  if (!(await hasColumn(db, 'queue_create', 'live'))) {
    await db.execAsync('ALTER TABLE queue_create ADD COLUMN live INTEGER NOT NULL DEFAULT 0')
  }
  /* Schema 4 (ADR-0087): a position carries the resource of the chapter it
   * sits in, so an adopted library row keeps the chapter the other client
   * named — the ordinal alone is derived, and shifts. A database created
   * before this column gets it here. */
  if (!(await hasColumn(db, 'position', 'href'))) {
    await db.execAsync('ALTER TABLE position ADD COLUMN href TEXT')
  }
  /* Schema 5 (ADR-0089): a position carries where inside that chapter it sits,
   * the one page scale both engines measure the same way — the whole-book
   * `fraction` has drifted from the other client's by the time a chapter is
   * reached. A database created before this column gets it here. */
  if (!(await hasColumn(db, 'position', 'chapter_fraction'))) {
    await db.execAsync('ALTER TABLE position ADD COLUMN chapter_fraction REAL')
  }
  await db.execAsync('PRAGMA user_version=5;')
}

async function hasColumn(
  db: SQLiteDatabase,
  table: string,
  column: string,
): Promise<boolean> {
  const columns = await db.getAllAsync<{ name: string }>(
    'SELECT name FROM pragma_table_info(?)',
    [table],
  )
  return columns.some((row) => row.name === column)
}
