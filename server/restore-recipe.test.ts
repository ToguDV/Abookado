import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { deleteBook, insertBook, setOwnerCover } from './catalogue/repository.ts'
import {
  absolutePath,
  bookRelativePath,
  coverRelativePath,
  createStorage,
  customCoverRelativePath,
  writeBytes,
} from './catalogue/storage.ts'
import { closeDatabase, openDatabase } from './db.ts'

/**
 * The restore recipe in `docs/DEPLOYMENT.md` is what a box owner runs with a
 * snapshot in hand. The archive carries `backup.db` beside `books/` and
 * `covers/`; after the snapshot a deleted book's bytes are unlinked and a
 * replaced cover moves to a new digest-named path, so restoring only
 * `backup.db` leaves the restored rows naming files the archive still holds
 * but the live volume no longer does.
 */

const DOC = new URL('../docs/DEPLOYMENT.md', import.meta.url)

const dirs: string[] = []

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

/** The member list of the documented `tar xzf /backup/library.tgz -C /data …` line. */
function documentedRestoreMembers(): string[] {
  const doc = readFileSync(DOC, 'utf8')
  const match = /tar xzf \/backup\/library\.tgz -C \/data([^\n&']*)/.exec(doc)
  assert.ok(match, 'docs/DEPLOYMENT.md documents the restore tar line')
  return match[1].trim().split(/\s+/).filter(Boolean)
}

test('both documented archives carry the member the restore extracts', () => {
  const doc = readFileSync(DOC, 'utf8')
  const members = documentedRestoreMembers()
  assert.ok(members.includes('backup.db'), 'the restore recipe extracts backup.db')
  const archives = doc.split('\n').filter((line) => line.includes('tar czf /backup/library.tgz'))
  assert.equal(archives.length, 2, 'both backup recipes (online snapshot and stopped container) write library.tgz')
  for (const line of archives) {
    const listed = line.slice(line.indexOf('-C /data') + '-C /data'.length).replace(/;.*$/, '')
    for (const member of members) {
      assert.ok(
        new RegExp(`(^|\\s)${member.replace('.', '\\.')}(\\s|$)`).test(listed),
        `an archive recipe drops the ${member} member the restore extracts: ${line.trim()}`,
      )
    }
  }
})

test('a restored snapshot finds the book and cover bytes its rows name after files changed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-restore-'))
  dirs.push(dir)
  const data = join(dir, 'data')
  const storage = createStorage(data)

  /* the book that is deleted after the snapshot */
  const deletedHash = 'a'.repeat(64)
  const deletedBook = bookRelativePath(deletedHash, 'epub')
  const deletedCover = coverRelativePath(deletedHash, 'jpg')
  await writeBytes(storage, deletedBook, Buffer.from('deleted book bytes'))
  await writeBytes(storage, deletedCover, Buffer.from('deleted cover bytes'))

  /* the book whose owner cover is replaced after the snapshot: the old path
     embeds the old image digest and is unlinked */
  const replacedHash = 'b'.repeat(64)
  const replacedBook = bookRelativePath(replacedHash, 'epub')
  const oldCustom = customCoverRelativePath(replacedHash, '1'.repeat(64), 'jpg')
  const newCustom = customCoverRelativePath(replacedHash, '2'.repeat(64), 'jpg')
  await writeBytes(storage, replacedBook, Buffer.from('kept book bytes'))
  await writeBytes(storage, oldCustom, Buffer.from('old custom cover bytes'))

  const dbPath = join(data, 'library.db')
  let db = openDatabase(dbPath)
  const deleted = insertBook(db, {
    title: 'Deleted after snapshot',
    authors: [],
    format: 'epub',
    path: deletedBook,
    size: 18,
    hash: deletedHash,
    originalName: 'deleted.epub',
    language: null,
    coverPath: deletedCover,
    coverMime: 'image/jpeg',
    titleSource: 'file',
    subjects: [],
    genres: [],
  })
  const replaced = insertBook(db, {
    title: 'Cover replaced after snapshot',
    authors: [],
    format: 'epub',
    path: replacedBook,
    size: 15,
    hash: replacedHash,
    originalName: 'replaced.epub',
    language: null,
    coverPath: null,
    coverMime: null,
    titleSource: 'file',
    subjects: [],
    genres: [],
  })
  setOwnerCover(db, replaced.id, { path: oldCustom, mime: 'image/jpeg' })
  await (db as unknown as { backup: (path: string) => Promise<void> }).backup(
    join(data, 'backup.db'),
  )
  closeDatabase(db)

  /* the documented snapshot archive, taken while the files were on the volume */
  const archive = join(dir, 'library.tgz')
  execFileSync('tar', ['czf', archive, '-C', data, 'backup.db', 'books', 'covers'])

  /* after the snapshot: delete one book and replace the other's custom cover */
  db = openDatabase(dbPath)
  deleteBook(db, deleted.id)
  setOwnerCover(db, replaced.id, { path: newCustom, mime: 'image/jpeg' })
  closeDatabase(db)
  rmSync(absolutePath(storage, deletedBook))
  rmSync(absolutePath(storage, deletedCover))
  rmSync(absolutePath(storage, oldCustom))
  await writeBytes(storage, newCustom, Buffer.from('new custom cover bytes'))

  /* the documented restore: extract the recipe's members and swap the
     snapshot's database into place, dropping the old one and its log */
  rmSync(dbPath, { force: true })
  rmSync(`${dbPath}-wal`, { force: true })
  rmSync(`${dbPath}-shm`, { force: true })
  rmSync(join(data, 'backup.db'), { force: true })
  execFileSync('tar', ['xzf', archive, '-C', data, ...documentedRestoreMembers()])
  rmSync(dbPath, { force: true })
  renameSync(join(data, 'backup.db'), dbPath)
  rmSync(join(data, 'backup.db'), { force: true })

  db = openDatabase(dbPath)
  try {
    const rows = db
      .prepare('select id, path, cover_path, custom_cover_path from book order by id')
      .all() as Array<{
      id: number
      path: string
      cover_path: string | null
      custom_cover_path: string | null
    }>

    assert.equal(rows.length, 2, 'both rows from the snapshot are restored')
    for (const row of rows) {
      assert.ok(existsSync(join(data, row.path)), `restored row ${row.id} lost its book file ${row.path}`)
      if (row.cover_path) {
        assert.ok(
          existsSync(join(data, row.cover_path)),
          `restored row ${row.id} lost its cover file ${row.cover_path}`,
        )
      }
      if (row.custom_cover_path) {
        assert.ok(
          existsSync(join(data, row.custom_cover_path)),
          `restored row ${row.id} lost its custom cover ${row.custom_cover_path}`,
        )
      }
    }
  } finally {
    closeDatabase(db)
  }
})
