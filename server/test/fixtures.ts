/**
 * Real files, built from scratch. The importers are tested against bytes that
 * follow the specs (ZIP central directory, PDF Info dict, PalmDB/MOBI/EXTH),
 * not against mocks of the parsers.
 */
import { deflateRawSync } from 'node:zlib'

/* ---------------------------------------------------------------- ZIP ---- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[index] = value >>> 0
  }
  return table
})()

function crc32(data: Buffer): number {
  let crc = 0xffffffff
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export type ZipInput = { name: string; data: Buffer | string; deflate?: boolean }

export function writeZip(entries: ZipInput[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8')
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data)
    const method = entry.deflate ? 8 : 0
    const body = entry.deflate ? deflateRawSync(raw) : raw
    const crc = crc32(raw)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(name.length, 26)
    locals.push(local, name, body)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, name)

    offset += 30 + name.length + body.length
  }

  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)

  return Buffer.concat([...locals, directory, end])
}

/* A real 1×1 PNG, so the cover endpoint serves something a browser could show. */
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

/* --------------------------------------------------------------- EPUB ---- */

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function buildEpub(options: {
  title?: string
  authors?: string[]
  subjects?: string[]
  language?: string
  cover?: boolean
  /** declare the cover through <meta name="cover"> instead of properties */
  coverViaMeta?: boolean
  /** where the image lives inside the archive, e.g. Images/cover.jpg */
  coverFile?: string
  /** what <meta name="cover"> contains: an id or a path */
  coverMetaContent?: string
  opf?: string
} = {}): Buffer {
  const { title, authors = [], subjects = [], language = 'en', cover = true } = options

  const metadata = `
    ${title ? `<dc:title>${escapeXml(title)}</dc:title>` : ''}
    ${authors.map((author) => `<dc:creator>${escapeXml(author)}</dc:creator>`).join('\n')}
    ${subjects.map((subject) => `<dc:subject>${escapeXml(subject)}</dc:subject>`).join('\n')}
    ${language ? `<dc:language>${language}</dc:language>` : ''}
    ${cover && options.coverViaMeta ? `<meta name="cover" content="${options.coverMetaContent ?? 'cover-image'}"/>` : ''}
  `

  const coverItem =
    cover && !options.coverViaMeta
      ? `<item id="cover-image" href="${options.coverFile ?? 'images/cover.png'}" media-type="image/png" properties="cover-image"/>`
      : cover
        ? `<item id="cover-image" href="${options.coverFile ?? 'images/cover.png'}" media-type="image/png"/>`
        : ''

  const opf =
    options.opf ??
    `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">${metadata}</metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml"/>
    ${coverItem}
  </manifest>
  <spine/>
</package>`

  const container = `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`

  const entries: ZipInput[] = [
    { name: 'mimetype', data: 'application/epub+zip' },
    { name: 'META-INF/container.xml', data: container, deflate: true },
    { name: 'OEBPS/content.opf', data: opf, deflate: true },
    { name: 'OEBPS/nav.xhtml', data: '<html><body><nav/></body></html>' },
  ]
  if (cover) entries.push({ name: `OEBPS/${options.coverFile ?? 'images/cover.png'}`, data: TINY_PNG })

  return writeZip(entries)
}

/* ---------------------------------------------------------------- PDF ---- */

export function buildPdf(options: {
  title?: string
  author?: string
  /** write the title as a UTF-16BE hex string, as Word does */
  unicodeTitle?: boolean
  xmp?: boolean
  info?: boolean
} = {}): Buffer {
  const { title, author, unicodeTitle, xmp } = options
  const escape = (value: string) => value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')

  const titleEntry =
    title === undefined
      ? ''
      : unicodeTitle
        ? `/Title <${Buffer.from(`\ufeff${title}`, 'utf16le').swap16().toString('hex')}>`
        : `/Title (${escape(title)})`

  const info =
    options.info === false
      ? ''
      : `4 0 obj << ${titleEntry} ${author ? `/Author (${escape(author)})` : ''} >> endobj`

  const xmpObject = xmp
    ? `5 0 obj << /Type /Metadata /Subtype /XML >>
stream
<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/">
      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${xmp && title ? escapeXml(title) : 'XMP Title'}</rdf:li></rdf:Alt></dc:title>
      <dc:creator><rdf:Seq><rdf:li>Ada Lovelace</rdf:li></rdf:Seq></dc:creator>
      <dc:subject><rdf:Bag><rdf:li>Mathematics</rdf:li><rdf:li>Computing</rdf:li></rdf:Bag></dc:subject>
      <dc:language><rdf:Bag><rdf:li>en</rdf:li></rdf:Bag></dc:language>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>
endstream
endobj`
    : ''

  return Buffer.from(`%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj
3 0 obj << /Producer (fixture) >> endobj
${info}
${xmpObject}
trailer << /Root 1 0 R /Size 6 ${info ? '/Info 4 0 R' : ''} >>
%%EOF
`, 'latin1')
}

/* --------------------------------------------------------------- AZW3 ---- */

function exthRecord(type: number, value: Buffer): Buffer {
  const record = Buffer.alloc(8 + value.length)
  record.writeUInt32BE(type, 0)
  record.writeUInt32BE(8 + value.length, 4)
  value.copy(record, 8)
  return record
}

export function buildAzw3(options: {
  title?: string
  authors?: string[]
  subjects?: string[]
  language?: string
} = {}): Buffer {
  const { title = 'AzW3 Title', authors = [], subjects = [], language = 'en' } = options

  const exthRecords = Buffer.concat([
    ...authors.map((author) => exthRecord(100, Buffer.from(author, 'utf8'))),
    ...subjects.map((subject) => exthRecord(105, Buffer.from(subject, 'utf8'))),
    exthRecord(503, Buffer.from(title, 'utf8')),
    exthRecord(524, Buffer.from(language, 'utf8')),
  ])

  const exth = Buffer.alloc(12 + exthRecords.length)
  exth.write('EXTH', 0, 'latin1')
  exth.writeUInt32BE(exth.length, 4)
  exth.writeUInt32BE(
    authors.length + subjects.length + 2,
    8,
  )
  exthRecords.copy(exth, 12)

  const mobiHeaderLength = 232
  const fileTitle = Buffer.from(title, 'utf8')
  const record0Length = 16 + mobiHeaderLength + exth.length + fileTitle.length
  const record0 = Buffer.alloc(record0Length)

  /* PalmDOC header: compression 1 (none), everything else zero */
  record0.writeUInt16BE(1, 0)

  const mobi = 16
  record0.write('MOBI', mobi, 'latin1')
  record0.writeUInt32BE(mobiHeaderLength, mobi + 4)
  record0.writeUInt32BE(2, mobi + 8) /* mobi type: book */
  record0.writeUInt32BE(65001, mobi + 12) /* UTF-8 */
  record0.writeUInt32BE(16 + mobiHeaderLength + exth.length, mobi + 0x44)
  record0.writeUInt32BE(fileTitle.length, mobi + 0x48)
  record0.writeUInt32BE(0x40, mobi + 0x70) /* EXTH present */

  exth.copy(record0, mobi + mobiHeaderLength)
  fileTitle.copy(record0, mobi + mobiHeaderLength + exth.length)

  const text = Buffer.from('A paragraph of book text.')

  const tableStart = 78
  const record0Offset = tableStart + 8 * 2
  const record1Offset = record0Offset + record0.length

  const header = Buffer.alloc(78)
  header.write('Test Book', 0, 'latin1')
  header.write('BOOK', 60, 'latin1')
  header.write('MOBI', 64, 'latin1')
  header.writeUInt16BE(2, 76) /* records: 0 and 1 */

  const table = Buffer.alloc(16)
  table.writeUInt32BE(record0Offset, 0)
  table.writeUInt32BE(record1Offset, 8)

  return Buffer.concat([header, table, record0, text])
}
