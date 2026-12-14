import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { readEpubMetadata } from './import/epub.ts'
import { extractMetadata } from './import/index.ts'
import { buildEpub, TINY_PNG } from './test/fixtures.ts'

const dirs: string[] = []

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function writeEpub(data: Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), 'library-epub-'))
  dirs.push(dir)
  const path = join(dir, 'book.epub')
  writeFileSync(path, data)
  return path
}

test("an oversized cover never discards the EPUB's title and authors", () => {
  const path = writeEpub(
    buildEpub({
      title: 'The Emigrants',
      authors: ['W. G. Sebald'],
      subjects: ['Fiction'],
      coverData: Buffer.concat([TINY_PNG, Buffer.alloc(3 * 1024 * 1024 + 100, 0x20)]),
    }),
  )

  const metadata = extractMetadata(path, 'epub')

  assert.equal(metadata.title, 'The Emigrants')
  assert.deepEqual(metadata.authors, ['W. G. Sebald'])
  assert.deepEqual(metadata.subjects, ['Fiction'])
  assert.equal(metadata.language, 'en')
  assert.equal(metadata.cover, null)
})

test('a cover inside the read limit is still kept', () => {
  const path = writeEpub(
    buildEpub({
      title: 'The Emigrants',
      authors: ['W. G. Sebald'],
      subjects: ['Fiction'],
    }),
  )

  const metadata = extractMetadata(path, 'epub')

  assert.equal(metadata.title, 'The Emigrants')
  assert.deepEqual(metadata.authors, ['W. G. Sebald'])
  assert.deepEqual(metadata.cover, { data: TINY_PNG, mime: 'image/png', extension: 'png' })
})

test('readEpubMetadata returns the OPF fields when the cover cannot be read', () => {
  const path = writeEpub(
    buildEpub({
      title: 'The Emigrants',
      authors: ['W. G. Sebald'],
      subjects: ['Fiction'],
      coverData: Buffer.concat([TINY_PNG, Buffer.alloc(3 * 1024 * 1024 + 100, 0x20)]),
    }),
  )

  const metadata = readEpubMetadata(path)

  assert.equal(metadata.title, 'The Emigrants')
  assert.deepEqual(metadata.authors, ['W. G. Sebald'])
  assert.deepEqual(metadata.subjects, ['Fiction'])
  assert.equal(metadata.language, 'en')
  assert.equal(metadata.cover, null)
})
