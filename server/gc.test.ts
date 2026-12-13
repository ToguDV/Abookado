import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { ORPHAN_MIN_AGE_MS, findOrphans, reclaimOrphans, reclaimable } from './catalogue/orphans.ts'
import { insertBook } from './catalogue/repository.ts'
import {
  absolutePath,
  bookRelativePath,
  coverRelativePath,
  createStorage,
  writeBytes,
} from './catalogue/storage.ts'
import { openDatabase, type Db } from './db.ts'

const dirs: string[] = []
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'library-gc-'))
  dirs.push(dir)
  return { dir, db: openDatabase(':memory:'), storage: createStorage(dir) }
}

/** A blob old enough that no import can still be landing it. */
async function agedBlob(storage: ReturnType<typeof createStorage>, path: string, bytes: number) {
  await writeBytes(storage, path, Buffer.alloc(bytes, 0x20))
  const old = new Date(Date.now() - 2 * ORPHAN_MIN_AGE_MS)
  utimesSync(absolutePath(storage, path), old, old)
}

test('a blob whose import commits after the listing is not deleted', async () => {
  const { db, storage } = setup()
  const hash = 'a'.repeat(64)
  const path = bookRelativePath(hash, 'epub')
  await agedBlob(storage, path, 4096)

  /* what the pass reads a moment before it unlinks: nothing names this file
     yet, and it is far older than the age guard */
  const listed = await findOrphans({ db, storage })
  assert.deepEqual(
    listed.orphans.map((blob) => blob.path),
    [path],
  )
  assert.equal(reclaimable(listed.orphans[0]), true, 'old enough to be collected')

  /* the import finishes in that window: it renamed its bytes into place and
     committed the row afterwards, which is what `POST /api/books` does */
  insertBook(db, {
    title: 'Just landed',
    authors: [],
    format: 'epub',
    path,
    size: 4096,
    hash,
    originalName: 'just-landed.epub',
    language: null,
    coverPath: null,
    coverMime: null,
    titleSource: 'file',
    subjects: [],
    genres: [],
  })

  /* unlink carries no check of its own: the pass has to re-read the table */
  const result = await reclaimOrphans({ db, storage })

  assert.equal(
    existsSync(absolutePath(storage, path)),
    true,
    'a row names the blob, so the bytes stay',
  )
  assert.equal(result.removed, 0, 'nothing was removed')
  assert.deepEqual(result.failures, [])
})

test('a row committed while the pass is staging gets its bytes back', async () => {
  const { db, storage } = setup()
  const hash = 'b'.repeat(64)
  const path = bookRelativePath(hash, 'epub')
  await agedBlob(storage, path, 2048)

  /* The pass stages each candidate out of the tree, then reads the table again.
   * An import that commits in that window is the case the old pass could not
   * survive: it would unlink the bytes it had already listed. The wrapper below
   * commits the row exactly on the pass's re-read, which is the last instant
   * before the unlink. */
  let reads = 0
  const committing = {
    prepare(sql: string) {
      const statement = db.prepare(sql)
      if (!sql.startsWith('select path, cover_path, custom_cover_path')) return statement
      return {
        all: (...params: unknown[]) => {
          reads += 1
          if (reads === 2) {
            /* the guarantee the two phases buy, asserted at the instant the
               table is re-read: the candidate's path is already free (staged
               into tmp/), so an import committing now renames its own bytes
               onto a free path and nothing this pass unlinks can be them. */
            assert.equal(
              existsSync(absolutePath(storage, path)),
              false,
              'the candidate is staged out of the tree before the re-read',
            )
            assert.equal(readdirSync(storage.tmpDir).length, 1, 'and its bytes are in tmp/')
            insertBook(db, {
              title: 'Landed mid-pass',
              authors: [],
              format: 'epub',
              path,
              size: 2048,
              hash,
              originalName: 'landed.epub',
              language: null,
              coverPath: null,
              coverMime: null,
              titleSource: 'file',
              subjects: [],
              genres: [],
            })
          }
          return statement.all(...params)
        },
      }
    },
  } as unknown as Db

  const result = await reclaimOrphans({ db: committing, storage })

  assert.equal(
    existsSync(absolutePath(storage, path)),
    true,
    'the row committed before the unlink keeps its bytes',
  )
  assert.equal(result.claimed, 1, 'the blob was staged and put back')
  assert.equal(result.removed, 0)
  assert.deepEqual(readdirSync(storage.tmpDir), [], 'and no staged copy is left behind')

  await db.close?.()
})

test('a blob no row names and old enough is still removed', async () => {
  const { db, storage } = setup()
  const orphan = coverRelativePath('b'.repeat(64), 'jpg')
  const young = bookRelativePath('c'.repeat(64), 'epub')
  await agedBlob(storage, orphan, 2048)
  /* an import in flight: renamed into place, its row not committed yet */
  await writeBytes(storage, young, Buffer.alloc(1024, 0x20))

  const result = await reclaimOrphans({ db, storage })

  assert.equal(existsSync(absolutePath(storage, orphan)), false, 'the orphan is gone')
  assert.equal(existsSync(absolutePath(storage, young)), true, 'the young blob is left alone')
  assert.equal(result.removed, 1)
  assert.equal(result.bytes, 2048)
  assert.equal(result.young, 1)
  assert.deepEqual(result.failures, [])
})
