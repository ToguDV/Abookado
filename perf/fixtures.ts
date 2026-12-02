/**
 * The books the load tests import, built by the project's own fixtures:
 * real EPUBs and PDFs, not blobs with an extension.
 *
 *   npx tsx perf/fixtures.ts              # 300 small books + the large ones
 *   npx tsx perf/fixtures.ts --many 2700  # extra books, to watch a library grow
 *
 * Everything lands in `.tmp/perf/books` (git-ignored).
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  buildEpub,
  buildReadableEpub,
  buildReadablePdf,
  writeZip,
} from '../server/test/fixtures.ts'

const dir = resolve(import.meta.dirname, '..', '.tmp', 'perf', 'books')
mkdirSync(dir, { recursive: true })

const AUTHORS = ['Ada Lovelace', 'Grace Hopper', 'Isaac Asimov', 'Ursula K. Le Guin', 'Mary Shelley']
const SUBJECTS = ['Fiction', 'Science', 'History', 'Biography', 'Computing', 'Poetry', 'Travel']

const argv = process.argv.slice(2)
const many = argv.includes('--many') ? Number(argv[argv.indexOf('--many') + 1] ?? 0) : 0

/** Extra books, so the shelf and the search can be measured as the library grows. */
if (many > 0) {
  for (let index = 0; index < many; index += 1) {
    writeFileSync(
      join(dir, `growth-${index + 1}.epub`),
      buildEpub({
        title: `Growth ${index + 1} ${['Atlas', 'Garden', 'Machine', 'River', 'Signal'][index % 5]}`,
        authors: [AUTHORS[index % AUTHORS.length]],
        subjects: Array.from({ length: 5 }, (_, offset) => SUBJECTS[(index + offset) % SUBJECTS.length]),
      }),
    )
  }
  console.log(`${many} growth books in ${dir}`)
  process.exit(0)
}

/* the ordinary shelf: titles, authors and subjects the importers read for real */
for (let index = 0; index < 240; index += 1) {
  writeFileSync(
    join(dir, `shelf-${index + 1}.epub`),
    buildEpub({
      title: `Shelf Book ${index + 1}`,
      authors: [AUTHORS[index % AUTHORS.length]],
      subjects: [SUBJECTS[index % SUBJECTS.length], SUBJECTS[(index + 2) % SUBJECTS.length]],
      language: 'en',
    }),
  )
}

/* PDFs: page one is painted as the cover, and a range read has objects to cross */
for (let index = 0; index < 40; index += 1) {
  writeFileSync(
    join(dir, `document-${index + 1}.pdf`),
    buildReadablePdf({ title: `Document ${index + 1}`, author: 'Grace Hopper', pages: 12, padding: 4000 }),
  )
}

/* readables: the engine can actually open these, which is what the browser test needs */
for (let index = 0; index < 20; index += 1) {
  writeFileSync(
    join(dir, `reader-${index + 1}.epub`),
    buildReadableEpub({ title: `Reader Book ${index + 1}`, chapters: 6 }),
  )
}

/* a padded PDF, so a 64 KiB block really lands megabytes inside the file */
writeFileSync(
  join(dir, 'large-document.pdf'),
  buildReadablePdf({ title: 'A Large Document', author: 'Grace Hopper', pages: 40, padding: 2_000_000 }),
)

const container =
  '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">' +
  '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'
const opf = (title: string) =>
  '<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0">' +
  '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">' +
  `<dc:title>${title}</dc:title><dc:creator>Ada Lovelace</dc:creator></metadata>` +
  '<manifest/><spine/></package>'

/* 30 MB books for the upload tests: incompressible bytes stand in for artwork,
   so the request really carries them and the importer really reads the archive */
for (let index = 1; index <= 8; index += 1) {
  writeFileSync(
    join(dir, `bulk-${index}.epub`),
    writeZip([
      { name: 'mimetype', data: 'application/epub+zip' },
      { name: 'META-INF/container.xml', data: container },
      { name: 'OEBPS/content.opf', data: opf(`Bulk Book ${index}`) },
      { name: 'OEBPS/art.bin', data: randomBytes(30 * 1024 * 1024) },
    ]),
  )
}

/* one book under the 200 MB ceiling, for the single huge upload */
writeFileSync(
  join(dir, 'huge.epub'),
  writeZip([
    { name: 'mimetype', data: 'application/epub+zip' },
    { name: 'META-INF/container.xml', data: container },
    { name: 'OEBPS/content.opf', data: opf('Huge Book') },
    { name: 'OEBPS/art.bin', data: randomBytes(180 * 1024 * 1024) },
  ]),
)

console.log(`fixtures in ${dir}: 240 shelf EPUBs, 40 PDFs, 20 readables, 8 bulk, 1 huge, 1 padded PDF`)
