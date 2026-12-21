import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { buildApp } from './app.ts'
import { createSession } from './auth/session-store.ts'
import { upsertOwner } from './auth/service.ts'
import { capStoredCovers } from './catalogue/backfill.ts'
import { insertBook } from './catalogue/repository.ts'
import { absolutePath, createStorage, customCoverRelativePath } from './catalogue/storage.ts'
import { loadConfig } from './config.ts'
import { openDatabase, type Db } from './db.ts'
import { imageType } from './import/image.ts'
import { coverImage } from './test/fixtures.ts'

const USERNAME = 'owner'
const PASSWORD = 'correct-horse-battery'
const dirs: string[] = []

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

type Statement = ReturnType<Db['prepare']>

/**
 * A db whose next matching statement runs `after` once its update commits a
 * change — the owner's cover upload landing right behind the pass's repoint.
 */
function dbAfterUpdate(db: Db, when: (sql: string) => boolean, afterUpdate: () => void): Db {
  let fired = false
  return new Proxy(db, {
    get(target, property) {
      const value = Reflect.get(target, property, target)
      if (property !== 'prepare') {
        return typeof value === 'function' ? value.bind(target) : value
      }

      return (sql: string): Statement => {
        const statement = target.prepare(sql)
        if (fired || !when(sql)) return statement

        return new Proxy(statement, {
          get(stmtTarget, stmtProperty) {
            if (stmtProperty === 'run') {
              return (...args: unknown[]) => {
                const result = (
                  stmtTarget as unknown as { run: (...values: unknown[]) => { changes: number } }
                ).run(...args)
                if (!fired && result.changes > 0) {
                  fired = true
                  afterUpdate()
                }
                return result
              }
            }
            const stmtValue = Reflect.get(stmtTarget, stmtProperty, stmtTarget)
            return typeof stmtValue === 'function' ? stmtValue.bind(stmtTarget) : stmtValue
          },
        })
      }
    },
  }) as Db
}

test('a cover commit landing after the cap pass repoint is not unlinked by its cleanup', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-backfill-'))
  dirs.push(dir)
  const db = openDatabase(':memory:')
  const storage = createStorage(dir)
  const config = loadConfig({
    databasePath: ':memory:',
    dataDir: dir,
    cookieSecure: false,
    sessionTtlMs: 60_000,
    maxUploadBytes: 5 * 1024 * 1024,
  })
  upsertOwner(db, USERNAME, PASSWORD)
  const app = buildApp({ db, config })
  const { token } = createSession(db, 1, config.sessionTtlMs)
  const cookie = `library_session=${token}`

  const hash = 'a'.repeat(64)
  const original = await coverImage(600, 900)
  const type = imageType(original)
  assert.ok(type)
  const oldPath = customCoverRelativePath(
    hash,
    createHash('sha256').update(original).digest('hex'),
    type.extension,
  )
  writeFileSync(absolutePath(storage, oldPath), original)
  const bookPath = `books/aa/${hash}.epub`
  mkdirSync(join(dir, 'books/aa'), { recursive: true })
  writeFileSync(join(dir, bookPath), 'x')
  const book = insertBook(db, {
    title: 'Race',
    authors: ['A'],
    format: 'epub',
    path: bookPath,
    size: 1,
    hash,
    originalName: 'race.epub',
    language: null,
    coverPath: null,
    coverMime: null,
    titleSource: 'file',
    subjects: [],
    genres: [],
    now: 1,
  })
  db.prepare('update book set custom_cover_path = ?, custom_cover_mime = ? where id = ?').run(
    oldPath,
    type.mime,
    book.id,
  )

  let injected = false
  const racing = dbAfterUpdate(
    db,
    (sql) =>
      sql.includes('cover_version = cover_version + 1') &&
      sql.includes('custom_cover_path = ?') &&
      sql.includes('where id = ? and cover_path is ?'),
    () => {
      injected = true
      db.prepare(
        `update book
            set custom_cover_path = ?, custom_cover_mime = ?,
                cover_version = cover_version + 1
          where id = ?`,
      ).run(oldPath, type.mime, book.id)
    },
  )

  const report = await capStoredCovers({ db: racing, storage, force: true })
  assert.equal(injected, true, 'the owner commit landed after the repoint')
  assert.equal(report.skipped, 0)

  const row = db
    .prepare('select custom_cover_path from book where id = ?')
    .get(book.id) as { custom_cover_path: string | null }
  assert.equal(row.custom_cover_path, oldPath, 'the row names the jacket the owner uploaded')
  assert.equal(
    existsSync(absolutePath(storage, row.custom_cover_path)),
    true,
    'the file the row names stays on disk',
  )

  const served = await app.inject({
    method: 'GET',
    url: `/api/books/${book.id}/cover`,
    headers: { cookie },
  })
  assert.equal(served.statusCode, 200)
  await app.close()
})
