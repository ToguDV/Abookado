/**
 * Real files, built from scratch. The importers are tested against bytes that
 * follow the specs (ZIP central directory, PDF Info dict, PalmDB/MOBI/EXTH),
 * not against mocks of the parsers.
 */
import { deflateRawSync, deflateSync } from 'node:zlib'
import sharp from 'sharp'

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

/* A different real 1×1 image — the owner's own jacket, as opposed to the file's. */
export const TINY_GIF = Buffer.from(
  'R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==',
  'base64',
)

/**
 * A real image of a size a cover both can be and should not be: the shelf draws
 * a jacket 117–141 px wide, and an EPUB may carry one 20× that (ADR-0052). Drawn
 * with the library's own encoder, so it is a file the import really decodes.
 */
export async function coverImage(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 178, g: 43, b: 51 } },
  })
    .png()
    .toBuffer()
}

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
  /** the jacket's bytes; defaults to the 1×1 PNG the suite has always used */
  coverData?: Buffer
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
  if (cover)
    entries.push({
      name: `OEBPS/${options.coverFile ?? 'images/cover.png'}`,
      data: options.coverData ?? TINY_PNG,
    })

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

/**
 * A PDF 1.5 file whose cross-reference is a compressed stream and whose Info
 * dictionary lives inside a compressed object stream, the shape Word and
 * pdf.js write: there is no literal `N 0 obj` holding `/Title` for a text scan
 * to find, only a `/Type /XRef` stream, an `/Type /ObjStm` and a `startxref`.
 *
 * The object stream packs three objects and the Info dict is the middle one, as
 * in a real file: reading "the only object" or "the first object" picks the
 * decoy outline entry that also carries a `/Title`, so the middle position is
 * what makes the number lookup and the offset slice testable.
 *
 * Built in one pass over bytes: the cross-reference stream's own offset is the
 * cursor at the moment it is written, and the rows can be encoded (with the PNG
 * Up predictor real files use) before the stream that holds them exists.
 */
export function buildCompressedPdf(options: {
  title?: string
  author?: string
  /** add an XMP packet claiming a different title, to pin the precedence */
  xmpTitle?: string
  /** comment bytes before the cross-reference stream, to push the file past 6 MB */
  padBytes?: number
} = {}): Buffer {
  const {
    title = 'Compressed Title',
    author = 'Compressed Author',
    xmpTitle,
    padBytes = 0,
  } = options
  const escape = (value: string) =>
    value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')

  const chunks: string[] = []
  const offsets = new Map<number, number>()
  let cursor = 0

  const write = (chunk: string) => {
    chunks.push(chunk)
    cursor += Buffer.byteLength(chunk, 'latin1')
  }

  const object = (id: number, body: string) => {
    offsets.set(id, cursor)
    write(`${id} 0 obj\n${body}\nendobj\n`)
  }

  const objectStream = 4
  const infoObject = 6
  const xrefId = 8
  const metadataId = 9

  write('%PDF-1.5\n')
  object(1, `<< /Type /Catalog /Pages 2 0 R${xmpTitle ? ` /Metadata ${metadataId} 0 R` : ''} >>`)
  object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
  object(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>')

  /*
   * Objects 5, 6 and 7 live inside object stream 4. Object 5 is an outline entry
   * that carries a `/Title` too, and the document info (6) is packed second: a
   * lookup that takes the first object would report the decoy.
   */
  const packedObjects = [
    { number: 5, body: '<< /Title (Chapter One, A Decoy) /Parent 1 0 R >>' },
    {
      number: infoObject,
      body: `<< /Title (${escape(title)}) /Author (${escape(author)}) /Producer (fixture) >>`,
    },
    { number: 7, body: '<< /Type /Annot /Subtype /Link /Contents (a third packed object) >>' },
  ]

  const pairs: string[] = []
  const bodies: string[] = []
  let packedCursor = 0
  for (const packedObject of packedObjects) {
    pairs.push(`${packedObject.number} ${packedCursor}`)
    bodies.push(packedObject.body)
    packedCursor += packedObject.body.length + 1 /* the newline before the next object */
  }

  const header = `${pairs.join(' ')} `
  const packed = deflateSync(Buffer.from(header + bodies.join('\n'), 'latin1'))
  object(
    objectStream,
    `<< /Type /ObjStm /N ${packedObjects.length} /First ${header.length} /Filter /FlateDecode ` +
      `/Length ${packed.length} >>\nstream\n${packed.toString('latin1')}\nendstream`,
  )

  if (xmpTitle) {
    const packet =
      `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>` +
      '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF ' +
      'xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
      '<rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/">' +
      `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(xmpTitle)}</rdf:li></rdf:Alt></dc:title>` +
      '</rdf:Description></rdf:RDF></x:xmpmeta>' +
      '<?xpacket end="w"?>'

    object(
      metadataId,
      `<< /Type /Metadata /Subtype /XML /Length ${Buffer.byteLength(packet, 'latin1')} >>` +
        `\nstream\n${packet}\nendstream`,
    )
  }

  /*
   * Padding is a comment, so it is legal PDF and it moves the cross-reference
   * stream past the importer's 6 MB whole-file window without changing the
   * objects: the same bytes read whole carry a title, read from two windows
   * they must not be read at all.
   */
  if (padBytes > 0) write(`%${'x'.repeat(padBytes)}\n`)

  const size = xmpTitle ? metadataId + 1 : xrefId + 1
  const xrefOffset = cursor

  /* /W [1 2 1]: type, then an offset or an object-stream number, then a generation or index */
  const rows = Array.from({ length: size }, (_, id): [number, number, number] => {
    if (id === 0) return [0, 0, 255]
    const packedOffset = packedObjects.findIndex((packedObject) => packedObject.number === id)
    if (packedOffset >= 0) return [2, objectStream, packedOffset]
    return [1, offsets.get(id) ?? xrefOffset, 0]
  })

  const columns = 4
  const encoded = Buffer.alloc(size * (columns + 1))
  let previous = Buffer.alloc(columns)
  for (const [row, [type, second, third]] of rows.entries()) {
    const values = Buffer.from([type, (second >> 8) & 0xff, second & 0xff, third])
    encoded[row * (columns + 1)] = 2 /* PNG Up */
    for (let index = 0; index < columns; index += 1) {
      encoded[row * (columns + 1) + 1 + index] = (values[index] - previous[index]) & 0xff
    }
    previous = values
  }

  const table = deflateSync(encoded)
  object(
    xrefId,
    `<< /Type /XRef /Size ${size} /W [1 2 1] /Index [0 ${size}] /Root 1 0 R /Info ${infoObject} 0 R ` +
      `/Filter /FlateDecode /DecodeParms << /Columns ${columns} /Predictor 12 >> ` +
      `/Length ${table.length} >>\nstream\n${table.toString('latin1')}\nendstream`,
  )

  write(`startxref\n${xrefOffset}\n%%EOF\n`)

  return Buffer.from(chunks.join(''), 'latin1')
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

/* ------------------------------------------------ reader-shaped files ---- */

/**
 * The builders above carry metadata and nothing to read on purpose: they test
 * the importers, which never look inside a spine. The engine does, so the
 * browser suite needs files with chapters and pages, built to the same specs.
 */

const PROSE = [
  'A library is a slow machine: it remembers where you stopped and waits there.',
  'The page turns under a thumb, which is the only progress bar that ever mattered.',
  'Every shelf has a gap in it, and the gap is the interesting part.',
  'Chapter breaks are promises that the next thing will be shorter than the last.',
]

/** Unique prose: the same four sentences, rotated, numbered so a page has text of its own. */
function paragraphs(count: number, offset = 0): string {
  return Array.from(
    { length: count },
    (_, index) => `<p>${index + 1 + offset}. ${PROSE[(index + offset) % PROSE.length]}</p>`,
  ).join('')
}

function chapterDocument(
  title: string,
  paragraphsInChapter: number,
  offset: number,
  publisherPaint = false,
): string {
  const style = publisherPaint
    ? `<style type="text/css">
      body { background-color: #fefefe; color: #000000; }
      .painted-heading { background-color: #e7e7e7 !important; border: 1px solid #333333; }
      .publisher-link { color: #0000cc !important; }
    </style>`
    : ''
  const painted = publisherPaint
    ? `<h2 class="painted-subtitle" style="background-color: #f4f4f4; color: #222222">A painted subtitle</h2>
    <p><a class="publisher-link" href="#top">A publisher link</a></p>`
    : ''
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en">
  <head><title>${escapeXml(title)}</title>${style}</head>
  <body>
    <h1${publisherPaint ? ' class="painted-heading"' : ''}>${escapeXml(title)}</h1>
    ${painted}
    ${paragraphs(paragraphsInChapter, offset)}
  </body>
</html>`
}

/**
 * An EPUB the engine can open: a nav document, a cover image and a spine of
 * chapters with real prose (several pages each at the default text size).
 */
export function buildReadableEpub(
  options: {
    title?: string
    authors?: string[]
    subjects?: string[]
    chapters?: number
    paragraphsPerChapter?: number
    /** a publisher sheet that boxes headings in pale fills and inks, as Calibre conversions do */
    publisherPaint?: boolean
  } = {},
): Buffer {
  const {
    title = 'A Readable Book',
    authors = ['Ada Lovelace'],
    subjects = ['Fiction'],
    chapters = 3,
    /* long enough that a chapter is several pages, so a position inside it is not "finished" */
    paragraphsPerChapter = 40,
    publisherPaint = false,
  } = options

  const chapterIds = Array.from({ length: chapters }, (_, index) => `ch${index + 1}`)

  const nav =
    `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en">
  <head><title>Contents</title></head>
  <body>
    <nav epub:type="toc">
      <h1>Contents</h1>
      <ol>
        ${chapterIds.map((id, index) => `<li><a href="text/${id}.xhtml">Chapter ${index + 1}</a></li>`).join('\n        ')}
      </ol>
    </nav>
  </body>
</html>`

  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:00000000-0000-4000-8000-00000000read</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    ${authors.map((author) => `<dc:creator>${escapeXml(author)}</dc:creator>`).join('\n    ')}
    ${subjects.map((subject) => `<dc:subject>${escapeXml(subject)}</dc:subject>`).join('\n    ')}
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover-image" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    ${chapterIds.map((id) => `<item id="${id}" href="text/${id}.xhtml" media-type="application/xhtml+xml"/>`).join('\n    ')}
  </manifest>
  <spine>
    ${chapterIds.map((id) => `<itemref idref="${id}"/>`).join('\n    ')}
  </spine>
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
    { name: 'OEBPS/nav.xhtml', data: nav, deflate: true },
    { name: 'OEBPS/images/cover.png', data: TINY_PNG },
    ...chapterIds.map((id, index) => ({
      name: `OEBPS/text/${id}.xhtml`,
      data: chapterDocument(
        `Chapter ${index + 1}`,
        paragraphsPerChapter,
        index * paragraphsPerChapter,
        publisherPaint,
      ),
      deflate: true,
    })),
  ]

  return writeZip(entries)
}

/**
 * A pre-paginated EPUB the engine opens in its fixed-layout renderer:
 * `rendition:layout` routes `foliate-view` to `foliate-fxl`, and the viewport
 * meta is the page size that renderer reads. The passage sits at a fixed
 * offset from the page's top left on purpose — a selection there is displaced
 * by a whole page offset when the frame's zoom scale is dropped, which is
 * what the palette-anchor test measures (ex-gap 7). `rendition:spread` is
 * `none`, so one page is on screen at a time whatever the window's shape.
 */
export function buildFixedLayoutEpub(
  options: {
    title?: string
    authors?: string[]
    subjects?: string[]
    pages?: number
  } = {},
): Buffer {
  const {
    title = 'A Fixed-Layout Book',
    authors = ['Ada Lovelace'],
    subjects = [],
    pages = 2,
  } = options

  const pageIds = Array.from({ length: pages }, (_, index) => `page${index + 1}`)

  const pageDocument = (label: string, passage: string): string => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en">
  <head>
    <title>${escapeXml(label)}</title>
    <meta name="viewport" content="width=400, height=600"/>
  </head>
  <body style="margin:0">
    <p style="position:absolute;left:140px;top:260px;margin:0;white-space:nowrap;font-size:20px">${escapeXml(passage)}</p>
  </body>
</html>`

  const nav =
    `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en">
  <head><title>Contents</title></head>
  <body>
    <nav epub:type="toc">
      <h1>Contents</h1>
      <ol>
        ${pageIds.map((id, index) => `<li><a href="text/${id}.xhtml">Page ${index + 1}</a></li>`).join('\n        ')}
      </ol>
    </nav>
  </body>
</html>`

  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">urn:uuid:00000000-0000-4000-8000-00000000fixed</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    ${authors.map((author) => `<dc:creator>${escapeXml(author)}</dc:creator>`).join('\n    ')}
    ${subjects.map((subject) => `<dc:subject>${escapeXml(subject)}</dc:subject>`).join('\n    ')}
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
    <meta property="rendition:layout">pre-paginated</meta>
    <meta property="rendition:spread">none</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="cover-image" href="images/cover.png" media-type="image/png" properties="cover-image"/>
    ${pageIds.map((id) => `<item id="${id}" href="text/${id}.xhtml" media-type="application/xhtml+xml"/>`).join('\n    ')}
  </manifest>
  <spine>
    ${pageIds.map((id) => `<itemref idref="${id}"/>`).join('\n    ')}
  </spine>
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
    { name: 'OEBPS/nav.xhtml', data: nav, deflate: true },
    { name: 'OEBPS/images/cover.png', data: TINY_PNG },
    ...pageIds.map((id, index) => ({
      name: `OEBPS/text/${id}.xhtml`,
      data: pageDocument(`Page ${index + 1}`, `A fixed-layout passage, page ${index + 1}.`),
      deflate: true,
    })),
  ]

  return writeZip(entries)
}

/**
 * A PDF with real pages: pdf.js needs a cross-reference table and a page with a
 * content stream, not the trailer-only file the metadata tests use.
 */
export function buildReadablePdf(
  options: { title?: string; author?: string; pages?: number; padding?: number } = {},
): Buffer {
  const {
    title = 'A Readable Document',
    author = 'Grace Hopper',
    pages = 3,
    /* A comment after the header is legal PDF and moves every object's offset,
     * which is what a range-reading test needs: page objects far from the
     * first chunk, so a reader that fetches them has provably not fetched the
     * whole file. Zero keeps every existing fixture byte-identical. */
    padding = 0,
  } = options

  /* offsets are byte positions, so the whole file is assembled as latin1 text */
  const chunks: string[] = []
  const offsets = new Map<number, number>()
  let cursor = 0

  const write = (chunk: string) => {
    chunks.push(chunk)
    cursor += Buffer.byteLength(chunk, 'latin1')
  }

  const object = (id: number, body: string) => {
    offsets.set(id, cursor)
    write(`${id} 0 obj\n${body}\nendobj\n`)
  }

  const escape = (value: string) =>
    value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')

  /* 1 catalog, 2 page tree, 3 font, then a page and a content stream per page */
  const pageIds = Array.from({ length: pages }, (_, index) => 4 + index * 2)
  const infoId = 4 + pages * 2

  write('%PDF-1.4\n')
  if (padding > 0) write(`%${'x'.repeat(padding)}\n`)
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  object(
    2,
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages} >>`,
  )
  object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')

  for (const [index, pageId] of pageIds.entries()) {
    const contentId = pageId + 1
    const lines = Array.from(
      { length: 8 },
      (_, line) => `${44 + (index + line) % 4}. ${PROSE[line % PROSE.length]}`,
    )

    const stream = [
      'BT /F1 22 Tf 72 720 Td (Page ' + (index + 1) + ') Tj ET',
      ...lines.map(
        (line, lineIndex) =>
          `BT /F1 12 Tf 72 ${680 - lineIndex * 20} Td (${escape(line)}) Tj ET`,
      ),
    ].join('\n')

    object(
      pageId,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
        `/Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`,
    )
    object(contentId, `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`)
  }

  object(infoId, `<< /Title (${escape(title)}) /Author (${escape(author)}) /Producer (fixture) >>`)

  const xrefOffset = cursor
  const size = infoId + 1
  const entries = Array.from({ length: size }, (_, id) =>
    id === 0 ? '0000000000 65535 f \n' : `${String(offsets.get(id) ?? 0).padStart(10, '0')} 00000 n \n`,
  ).join('')

  write(`xref\n0 ${size}\n${entries}`)
  write(`trailer\n<< /Size ${size} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`)

  return Buffer.from(chunks.join(''), 'latin1')
}
