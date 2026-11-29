import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export type Db = Database.Database

/**
 * Append-only. `user_version` records how many have run, so a fresh database
 * and an existing one end up in the same shape.
 */
const MIGRATIONS = [
  /* 1 — one owner, one credential. The check makes a second row impossible. */
  `
  create table user (
    id            integer primary key check (id = 1),
    username      text    not null unique collate nocase,
    password_hash text    not null,
    created_at    integer not null,
    updated_at    integer not null
  );
  `,
  /* 2 — opaque sessions. Only the SHA-256 of the cookie token is stored. */
  `
  create table session (
    token_hash text    primary key,
    user_id    integer not null references user(id) on delete cascade,
    created_at integer not null,
    expires_at integer not null,
    user_agent text
  );

  create index session_expires on session(expires_at);
  `,
]

export function openDatabase(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })

  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = NORMAL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  migrate(db)
  return db
}

function migrate(db: Db) {
  const applied = db.pragma('user_version', { simple: true }) as number

  for (let version = applied; version < MIGRATIONS.length; version += 1) {
    db.transaction(() => {
      db.exec(MIGRATIONS[version])
      db.pragma(`user_version = ${version + 1}`)
    })()
  }
}
