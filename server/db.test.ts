import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import Database from 'better-sqlite3'
import { foldForSearch } from '../shared/search.ts'
import { listBooks } from './catalogue/repository.ts'
import { MIGRATIONS, closeDatabase, openDatabase } from './db.ts'

/**
 * The migrations are append-only and run on a real library, so the shape a
 * shipped version left behind is what has to be tested — not a fresh database,
 * which is all the rest of the suite ever sees (ADR-0037 rebuilt `annot`).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const dirs: string[] = []

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

type AnnotRow = {
  id: string
  kind: string
  cfi: string
  excerpt: string | null
  note: string | null
  color: string
  created_at: number
  updated_at: number
}

test('the annotation rebuild gives every stored row a uuid and keeps its data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-migrate-'))
  dirs.push(dir)
  const path = join(dir, 'library.db')

  /* a library exactly as version 5 left it: integer ids and real rows */
  const before = new Database(path)
  for (const migration of MIGRATIONS.slice(0, 5)) before.exec(migration)
  before.pragma('user_version = 5')

  const now = Date.UTC(2026, 0, 2)
  before
    .prepare(
      `insert into book (id, title, format, path, size, hash, original_name, added_at, updated_at)
       values (1, 'Old Book', 'epub', '/books/old.epub', 10, 'hash', 'old.epub', ?, ?)`,
    )
    .run(now, now)

  const insert = before.prepare(
    `insert into annot (book_id, kind, cfi, excerpt, note, color, created_at, updated_at)
     values (1, ?, ?, ?, ?, ?, ?, ?)`,
  )
  insert.run('highlight', 'epubcfi(/6/4!/4/2)', 'A passage', 'A thought', 'sage', now, now)
  insert.run('bookmark', 'epubcfi(/6/6!/4/2)', null, null, 'opal', now + 1, now + 1)
  before.close()

  const db = openDatabase(path)
  assert.equal(db.pragma('user_version', { simple: true }), MIGRATIONS.length)

  const rows = db
    .prepare(
      'select id, kind, cfi, excerpt, note, color, created_at, updated_at from annot order by created_at',
    )
    .all() as AnnotRow[]

  assert.equal(rows.length, 2)
  for (const row of rows) assert.match(row.id, UUID)
  assert.deepEqual(
    rows.map((row) => [row.created_at, row.updated_at]),
    [
      [now, now],
      [now + 1, now + 1],
    ],
    'the rebuild keeps the clocks it found',
  )
  assert.equal(new Set(rows.map((row) => row.id)).size, 2, 'every row gets its own id')
  assert.deepEqual(
    rows.map(({ kind, cfi, excerpt, note, color }) => ({ kind, cfi, excerpt, note, color })),
    [
      {
        kind: 'highlight',
        cfi: 'epubcfi(/6/4!/4/2)',
        excerpt: 'A passage',
        note: 'A thought',
        color: 'sage',
      },
      {
        kind: 'bookmark',
        cfi: 'epubcfi(/6/6!/4/2)',
        excerpt: null,
        note: null,
        color: 'opal',
      },
    ],
  )

  /* the rebuilt table is the one the routes write: the index is back and the
   * cascade still takes the annotations with the book */
  const index = db
    .prepare("select 1 from sqlite_master where type = 'index' and name = 'annot_book'")
    .get()
  assert.ok(index, 'annot_book is rebuilt on the new table')

  /* every row this migration chain wrote is live: `deleted_at` is the tombstone
   * column ADR-0040 added, and NULL is "not deleted" */
  const tombstones = db
    .prepare('select count(*) as count from annot where deleted_at is not null')
    .get() as { count: number }
  assert.equal(tombstones.count, 0)

  db.prepare('delete from book where id = 1').run()
  const left = db.prepare('select count(*) as count from annot').get() as { count: number }
  assert.equal(left.count, 0, 'deleting the book still removes its annotations')

  db.close()
})

test('an existing session survives the sliding-renewal migration', () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-migrate-'))
  dirs.push(dir)
  const path = join(dir, 'library.db')

  /* a library exactly as version 6 left it, with a session already in use */
  const before = new Database(path)
  for (const migration of MIGRATIONS.slice(0, 6)) before.exec(migration)
  before.pragma('user_version = 6')

  const now = Date.UTC(2026, 0, 2)
  before
    .prepare(
      `insert into user (id, username, password_hash, created_at, updated_at)
       values (1, 'owner', 'scrypt$1$1$1$salt$key', ?, ?)`,
    )
    .run(now, now)
  before
    .prepare(
      `insert into session (token_hash, user_id, created_at, expires_at, user_agent)
       values ('hash', 1, ?, ?, 'test')`,
    )
    .run(now, now + 1000)
  before.close()

  const db = openDatabase(path)

  const session = db
    .prepare('select token_hash, expires_at, renewed_at from session')
    .get() as { token_hash: string; expires_at: number; renewed_at: number | null }
  assert.equal(session.token_hash, 'hash', 'a signed-in device is not logged out by the migration')
  assert.equal(session.expires_at, now + 1000)
  assert.equal(session.renewed_at, null, 'never renewed: the budget starts at created_at')

  const failure = db
    .prepare(
      `insert into login_failure (key, count, reset_at) values ('127.0.0.1', 10, ?)
       returning count`,
    )
    .get(now + 1000) as { count: number }
  assert.equal(failure.count, 10)

  const index = db
    .prepare("select 1 from sqlite_master where type = 'index' and name = 'login_failure_reset'")
    .get()
  assert.ok(index, 'the prune walks an index, not the table')

  db.close()
})

/**
 * Version 6 is what shipped before the tombstones (ADR-0040): uuids and no
 * `deleted_at`. A library that old has to open, keep its rows visible, and
 * answer the list query through the partial index the migration adds.
 */
test('a version-6 library gains the tombstone column and keeps its rows live', () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-migrate-'))
  dirs.push(dir)
  const path = join(dir, 'library.db')

  const before = new Database(path)
  for (const migration of MIGRATIONS.slice(0, 6)) before.exec(migration)
  before.pragma('user_version = 6')

  const now = Date.UTC(2026, 0, 2)
  before
    .prepare(
      `insert into book (id, title, format, path, size, hash, original_name, added_at, updated_at)
       values (1, 'Version Six', 'epub', '/books/six.epub', 10, 'hash-six', 'six.epub', ?, ?)`,
    )
    .run(now, now)

  const id = '6f1c8f4e-6a1d-4c2b-9a3e-0d5b7c9e1a2b'
  before
    .prepare(
      `insert into annot (id, book_id, kind, cfi, excerpt, note, color, created_at, updated_at)
       values (?, 1, 'highlight', 'epubcfi(/6/4!/4/2)', 'A passage', null, 'moss', ?, ?)`,
    )
    .run(id, now, now)
  before.close()

  const db = openDatabase(path)
  assert.equal(db.pragma('user_version', { simple: true }), MIGRATIONS.length)

  const rows = db.prepare('select id, deleted_at from annot').all() as Array<{
    id: string
    deleted_at: number | null
  }>
  assert.deepEqual(rows, [{ id, deleted_at: null }], 'the column arrives empty and the row stays live')

  /* the list query filters `deleted_at is null`, and the migration gives it an
   * index that already holds only those rows */
  const index = db
    .prepare("select sql from sqlite_master where type = 'index' and name = 'annot_live'")
    .get() as { sql: string } | undefined
  assert.ok(index, 'annot_live is created')
  assert.match(index.sql, /where deleted_at is null/)

  /* the filter is what the old row survives: a stamped row disappears from it */
  assert.equal(
    (
      db
        .prepare('select count(*) as count from annot where book_id = ? and deleted_at is null')
        .get(1) as { count: number }
    ).count,
    1,
  )
  db.prepare('update annot set deleted_at = ? where id = ?').run(now + 5_000, id)
  assert.equal(
    (
      db
        .prepare('select count(*) as count from annot where book_id = ? and deleted_at is null')
        .get(1) as { count: number }
    ).count,
    0,
  )

  db.close()
})

/**
 * The search index is a backfill, not only a trigger: a library that already
 * has books when migration 11 runs must come out searchable. A fresh
 * `:memory:` database never exercises that path — every other test in the
 * suite starts from zero rows (ADR-0046).
 */
test('a version-10 library becomes searchable when the index is backfilled', () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-migrate-'))
  dirs.push(dir)
  const path = join(dir, 'library.db')

  /* a shipped library: ten migrations, no index, real rows on both sides */
  const before = new Database(path)
  for (const migration of MIGRATIONS.slice(0, 10)) before.exec(migration)
  before.pragma('user_version = 10')

  const now = Date.UTC(2026, 0, 2)
  before
    .prepare(
      `insert into book (id, title, format, path, size, hash, original_name, title_source, added_at, updated_at)
       values (1, 'The Emigrants', 'epub', 'books/old.epub', 42, 'hash', 'old.epub', 'file', ?, ?)`,
    )
    .run(now, now)
  before.prepare('insert into person (id, name, sort_name, created_at) values (1, ?, ?, ?)')
    .run('W. G. Sebald', 'Sebald, W. G.', now)
  before.prepare('insert into book_author (book_id, person_id, position) values (1, 1, 0)').run()
  before.prepare("insert into tag (id, name, kind) values (1, 'Body-Mind-Spirit', 'subject')").run()
  before.prepare("insert into tag (id, name, kind) values (2, 'biography', 'genre')").run()
  before.prepare('insert into book_tag (book_id, tag_id) values (1, 1)').run()
  before.prepare('insert into book_tag (book_id, tag_id) values (1, 2)').run()
  before.close()

  const db = openDatabase(path)
  assert.equal(db.pragma('user_version', { simple: true }), MIGRATIONS.length)

  /* the backfill wrote the row the triggers would have written */
  const row = db
    .prepare('select title, authors, tags, tags_spaced from book_search where rowid = 1')
    .get() as { title: string; authors: string; tags: string; tags_spaced: string } | undefined
  assert.ok(row, 'the existing book got an index row')
  assert.equal(row.title, 'the emigrants')
  assert.equal(row.authors, 'w. g. sebald')
  assert.match(row.tags, /body-mind-spirit/)
  assert.match(row.tags_spaced, /body mind spirit/)

  /* and the route that reads the index agrees, on every field it promises */
  const found = (q: string) =>
    listBooks(db, { q }).books.map((book) => book.title)
  assert.deepEqual(found('migrants'), ['The Emigrants'])
  assert.deepEqual(found('sebald'), ['The Emigrants'])
  assert.deepEqual(found('body mind'), ['The Emigrants'])
  assert.deepEqual(found('biography'), ['The Emigrants'])

  db.close()
})

/**
 * A stored genre outside the closed set is hidden from the summary (ADR-0038),
 * so the search index an existing library already built cannot keep answering
 * for it: migration 20 clears the stale text and filters the triggers.
 */
test('a version-19 library loses a stale genre from the search index', () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-migrate-'))
  dirs.push(dir)
  const path = join(dir, 'library.db')

  const before = new Database(path)
  /* migration 11's triggers call `fold`, which `openDatabase` registers */
  before.function('fold', { deterministic: true }, (value) =>
    typeof value === 'string' ? foldForSearch(value) : '',
  )
  for (const migration of MIGRATIONS.slice(0, 19)) before.exec(migration)
  before.pragma('user_version = 19')

  const now = Date.UTC(2026, 0, 2)
  before
    .prepare(
      `insert into book (id, title, format, path, size, hash, original_name, title_source, added_at, updated_at)
       values (1, 'Old Shelf', 'epub', 'books/old.epub', 42, 'hash', 'old.epub', 'file', ?, ?)`,
    )
    .run(now, now)
  before.prepare("insert into tag (id, name, kind) values (1, 'biography', 'genre')").run()
  before.prepare("insert into tag (id, name, kind) values (2, 'western', 'genre')").run()
  before
    .prepare("insert into tag (id, name, kind) values (3, 'Body-Mind-Spirit', 'subject')")
    .run()
  before.prepare('insert into book_tag (book_id, tag_id) values (1, 1)').run()
  before.prepare('insert into book_tag (book_id, tag_id) values (1, 2)').run()
  before.prepare('insert into book_tag (book_id, tag_id) values (1, 3)').run()
  before.close()

  const db = openDatabase(path)
  assert.equal(db.pragma('user_version', { simple: true }), MIGRATIONS.length)

  const found = (q: string) => listBooks(db, { q }).books.map((book) => book.title)
  assert.deepEqual(found('western'), [], 'the stale genre is gone from the backfill')
  assert.deepEqual(found('biography'), ['Old Shelf'])
  assert.deepEqual(found('body mind'), ['Old Shelf'])

  /* and a link written after the migration does not put it back */
  db.prepare("insert into tag (id, name, kind) values (4, 'cowboy', 'genre')").run()
  db.prepare('insert into book_tag (book_id, tag_id) values (1, 4)').run()
  assert.deepEqual(found('cowboy'), [], 'the rebuilt trigger skips a stale genre')
  assert.deepEqual(found('body mind'), ['Old Shelf'])

  db.close()
})

/**
 * The durability level is a level, not a comment: `synchronous = NORMAL` under
 * WAL passes every other test in this suite and still loses the last commits
 * on a host crash, so the open that sets it is what has to be pinned (ADR-0074).
 */
test('openDatabase leaves the pragmas a durable commit needs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-pragma-'))
  dirs.push(dir)

  const db = openDatabase(join(dir, 'library.db'))
  assert.equal(db.pragma('journal_mode', { simple: true }), 'wal', 'WAL stays')
  assert.equal(
    db.pragma('synchronous', { simple: true }),
    2,
    'FULL: the log is fsynced before the commit is acknowledged',
  )
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1)
  assert.equal(db.pragma('busy_timeout', { simple: true }), 5000)
  closeDatabase(db)

  /* every other suite opens `:memory:`; the level is read there too, so a
   * drift would be invisible to them as well */
  const memory = openDatabase(':memory:')
  assert.equal(memory.pragma('synchronous', { simple: true }), 2)
  assert.equal(memory.pragma('foreign_keys', { simple: true }), 1)
  closeDatabase(memory)
})

/**
 * The shutdown path is what makes a stopped container a backup: the commits sit
 * in the log until a checkpoint, and a copy of `library.db` taken while the
 * server runs carries none of them. `closeDatabase` folds them back before the
 * handle goes away (ADR-0074).
 *
 * The reader below is why the test means the checkpoint and not the close:
 * SQLite checkpoints and deletes the log when the *last* connection goes, so a
 * `closeDatabase` reduced to `db.close()` passes this test as long as it is
 * alone. With a second connection still open, a bare close leaves every frame
 * in the log and the copy carries no table at all.
 */
test('closing a file database folds the log into it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-close-'))
  dirs.push(dir)
  const path = join(dir, 'library.db')

  const db = openDatabase(path)
  const now = Date.UTC(2026, 0, 2)
  db.prepare(
    `insert into book (title, format, path, size, hash, original_name, added_at, updated_at)
     values ('Still Here', 'epub', '/books/still.epub', 10, 'hash-close', 'still.epub', ?, ?)`,
  ).run(now, now)

  const log = `${path}-wal`
  assert.ok(statSync(log).size > 0, 'the commit is in the log, which a tar may miss')

  /* a connection that outlives the close, so the log cannot be folded back as a
   * side effect of being the last one out (ADR-0074) */
  const reader = new Database(path, { readonly: true })
  assert.equal(reader.pragma('journal_mode', { simple: true }), 'wal')

  closeDatabase(db)

  assert.equal(existsSync(log) ? statSync(log).size : 0, 0, 'nothing is left to replay')

  /* the copy a stopped server takes: the database file with nothing beside it */
  const snapshotPath = join(dir, 'snapshot.db')
  copyFileSync(path, snapshotPath)
  reader.close()

  const snapshot = new Database(snapshotPath)
  const rows = snapshot.prepare('select title from book').all() as Array<{ title: string }>
  assert.deepEqual(rows, [{ title: 'Still Here' }], 'the copy carries the written row')
  snapshot.close()
})
