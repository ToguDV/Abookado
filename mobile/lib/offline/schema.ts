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
 * - `annotation` — every annotation row this phone knows. `pending` marks a
 *   create the server has not accepted yet; a `deleted_at` stamp would be a
 *   tombstone rows this phone has not been told about, kept for symmetry
 *   with the server (local deletes remove the row and queue instead).
 * - `queue_progress` / `queue_create` / `queue_delete` — the writes that
 *   could not reach the server yet, one entry per book for progress and one
 *   per annotation id for the others. `capture` is the client capture time
 *   the server orders writes by (ADR-0023, ADR-0040).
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
     capture INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS queue_create_book_idx
     ON queue_create (book_id, capture)`,
  `CREATE TABLE IF NOT EXISTS queue_delete (
     book_id INTEGER NOT NULL,
     id TEXT NOT NULL,
     deleted_at INTEGER NOT NULL,
     PRIMARY KEY (book_id, id)
   )`,
] as const

/**
 * Switches on WAL and foreign-key enforcement, then creates whatever is
 * missing. Safe to run on every open: the statements are all idempotent.
 */
export async function migrate(db: SQLiteDatabase): Promise<void> {
  await db.execAsync('PRAGMA journal_mode=WAL;')
  await db.execAsync('PRAGMA foreign_keys=ON;')
  for (const statement of STATEMENTS) {
    await db.execAsync(statement)
  }
  await db.execAsync('PRAGMA user_version=1;')
}
