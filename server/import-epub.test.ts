import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { readEpubMetadata } from './import/epub.ts'
import { extractMetadata } from './import/index.ts'
import { buildEpub, TINY_PNG, writeZip } from './test/fixtures.ts'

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

test('an unreadable container.xml still yields the OPF metadata', () => {
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>The Emigrants</dc:title>
    <dc:creator>W. G. Sebald</dc:creator>
    <dc:subject>Fiction</dc:subject>
    <dc:language>en</dc:language>
  </metadata>
  <manifest/>
  <spine/>
</package>`
  const path = writeEpub(
    writeZip([
      { name: 'mimetype', data: 'application/epub+zip' },
      /* over the 256 KiB container limit, so reading it throws instead of returning bytes */
      { name: 'META-INF/container.xml', data: Buffer.alloc(256 * 1024 + 1, 0x20), deflate: true },
      { name: 'OEBPS/content.opf', data: opf, deflate: true },
    ]),
  )

  const metadata = extractMetadata(path, 'epub')

  assert.equal(metadata.title, 'The Emigrants')
  assert.deepEqual(metadata.authors, ['W. G. Sebald'])
  assert.deepEqual(metadata.subjects, ['Fiction'])
  assert.equal(metadata.language, 'en')
})

test('a UTF-16 OPF still yields the metadata', () => {
  const container = `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  const opfText = `<?xml version="1.0" encoding="utf-16"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>The Emigrants</dc:title>
    <dc:creator>W. G. Sebald</dc:creator>
    <dc:subject>Fiction</dc:subject>
    <dc:language>en</dc:language>
  </metadata>
  <manifest/>
  <spine/>
</package>`

  const encodings: ReadonlyArray<readonly [string, Buffer, (text: string) => Buffer]> = [
    ['utf-16le', Buffer.from([0xff, 0xfe]), (text) => Buffer.from(text, 'utf16le')],
    ['utf-16be', Buffer.from([0xfe, 0xff]), (text) => Buffer.from(text, 'utf16le').swap16()],
  ]

  for (const [label, bom, encode] of encodings) {
    const path = writeEpub(
      writeZip([
        { name: 'mimetype', data: 'application/epub+zip' },
        { name: 'META-INF/container.xml', data: container, deflate: true },
        { name: 'OEBPS/content.opf', data: Buffer.concat([bom, encode(opfText)]), deflate: true },
      ]),
    )

    const metadata = extractMetadata(path, 'epub')

    assert.equal(metadata.title, 'The Emigrants', label)
    assert.deepEqual(metadata.authors, ['W. G. Sebald'], label)
    assert.deepEqual(metadata.subjects, ['Fiction'], label)
    assert.equal(metadata.language, 'en', label)
  }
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
