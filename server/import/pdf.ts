import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { cleanText } from './text.ts'
import type { ExtractedMetadata } from './types.ts'
import { decodeEntities } from './xml.ts'

/**
 * PDF metadata is a best-effort read of `/Title` and `/Author` (Info dict) with
 * XMP as the fallback, because plenty of PDFs carry only one of the two, and
 * xref-stream PDFs hide the Info dict inside object streams.
 *
 * Scanning, not parsing: a real PDF parser is a large dependency, and the
 * alternative here is not "no metadata" but "whatever the file claims, marked
 * for review". Large files are read from both ends, never loaded whole.
 */
const WHOLE_FILE_LIMIT = 6 * 1024 * 1024
const HEAD_BYTES = 2 * 1024 * 1024
const TAIL_BYTES = 4 * 1024 * 1024
/** A stream that inflates past this is not a metadata stream. Refuse it, do not OOM. */
const STREAM_LIMIT = 8 * 1024 * 1024
/** Incremental updates chain `/Prev`; walk a few sections and give up. */
const XREF_SECTION_LIMIT = 8

export function readPdfMetadata(path: string): ExtractedMetadata {
  const { raw, whole } = readWindows(path)
  const info = readInfo(raw, whole)
  const xmp = readXmp(raw)

  return {
    title: info.title ?? xmp.title,
    authors: info.author ? [info.author] : xmp.authors,
    subjects: xmp.subjects,
    /* filled in by `extractMetadata`: the rule table lives one level up */
    genres: [],
    language: xmp.language,
    cover: null,
  }
}

function readWindows(path: string): { raw: string; whole: boolean } {
  const fd = openSync(path, 'r')

  try {
    const size = fstatSync(fd).size
    if (size <= WHOLE_FILE_LIMIT) return { raw: readText(fd, 0, size), whole: true }

    return {
      raw: `${readText(fd, 0, HEAD_BYTES)}\n${readText(fd, size - TAIL_BYTES, TAIL_BYTES)}`,
      /* the two windows are joined, so byte offsets no longer address the file */
      whole: false,
    }
  } finally {
    closeSync(fd)
  }
}

function readText(fd: number, position: number, length: number): string {
  const buffer = Buffer.alloc(length)
  const read = readSync(fd, buffer, 0, length, position)
  return buffer.toString('latin1', 0, read)
}

type InfoFields = {
  title: string | null
  author: string | null
}

/**
 * The trailer names the Info object (`/Info 4 0 R`); read the fields from that
 * object only. Scanning every `/Title` in the file is wrong — an outline or a
 * bookmark entry also has one, and it is usually the last thing in the file.
 *
 * Order: literal `/Info`, then `/Info` behind a compressed cross-reference and
 * object stream, then the shape-based scan. XMP stays the last fallback
 * (`readPdfMetadata` prefers whatever this returns).
 *
 * Decompressing before falling back to XMP, rather than the other way round,
 * keeps one precedence rule for compressed and uncompressed files: a title the
 * owner edited in Acrobat lives in the Info dict while the XMP packet often
 * still holds what the producing tool wrote at creation, so letting XMP win for
 * the compressed case would report a different title for the same edit. It also
 * costs nothing on files that have no such stream — one failed `startxref` scan.
 */
function readInfo(raw: string, whole: boolean): InfoFields {
  const declared = readDeclaredInfo(raw)
  if (declared.title && declared.author) return declared

  const result: InfoFields = { ...declared }

  if (whole && (!result.title || !result.author)) {
    const compressed = readCompressedInfo(raw)
    result.title ??= compressed.title
    result.author ??= compressed.author
  }

  for (const block of candidateInfoBlocks(raw)) {
    result.title ??= fieldInBlock(block, 'Title')
    result.author ??= fieldInBlock(block, 'Author')
  }

  return result
}

function readDeclaredInfo(raw: string): InfoFields {
  const pattern = /\/Info\s+(\d+)\s+(\d+)\s+R/g
  let match: RegExpExecArray | null
  let reference: { number: string; generation: string } | null = null

  while ((match = pattern.exec(raw)) !== null) {
    reference = { number: match[1], generation: match[2] }
  }
  if (!reference) return { title: null, author: null }

  const block = findObjectBlock(raw, reference.number, reference.generation)
  if (!block) return { title: null, author: null }

  return { title: fieldInBlock(block, 'Title'), author: fieldInBlock(block, 'Author') }
}

function findObjectBlock(raw: string, number: string, generation: string): string | null {
  const pattern = new RegExp(
    `(?:^|[\\s>])${number}\\s+${generation}\\s+obj\\b([\\s\\S]{0,12000}?)endobj`,
    'g',
  )
  let match: RegExpExecArray | null
  let block: string | null = null

  while ((match = pattern.exec(raw)) !== null) block = match[1]
  return block
}

type PdfObject = {
  /** the dictionary text, from the object header up to `stream` or `endobj` */
  dict: string
  /** stream bytes, cut to `/Length`; null when the object carries no stream */
  data: Buffer | null
}

type PdfReference = { number: number }

/** A cross-reference row: a literal object, one inside an object stream, or free. */
type XrefEntry =
  | { type: 1; offset: number }
  | { type: 2; streamNumber: number }
  | { type: 0 }

/**
 * A PDF 1.5+ file keeps its cross-reference in a stream (`/Type /XRef`) and, in
 * the same breath, moves the document info into a compressed object stream
 * (`/Type /ObjStm`). There is no `4 0 obj` to scan for, so the literal pass
 * above finds nothing and the title falls back to the file name.
 *
 * Read the cross-reference stream, walk its rows to the Info object, inflate the
 * object stream that holds it, read just that object. Every step returns `null`
 * on anything unexpected: a file with a broken table still imports, flagged for
 * review, exactly as before.
 */
function readCompressedInfo(raw: string): InfoFields {
  const empty: InfoFields = { title: null, author: null }
  const index = readXrefIndex(raw)
  if (!index.info) return empty

  const block = infoBlock(raw, index.entries, index.info)
  if (!block) return empty

  return { title: fieldInBlock(block, 'Title'), author: fieldInBlock(block, 'Author') }
}

/**
 * `startxref` names the newest section; `/Prev` chains to the older ones after an
 * incremental update. Rows from a newer section win, because they are the
 * current version of the object.
 */
function readXrefIndex(raw: string): {
  entries: Map<number, XrefEntry>
  info: PdfReference | null
} {
  const entries = new Map<number, XrefEntry>()
  const visited = new Set<number>()
  let info: PdfReference | null = null
  let offset = lastStartXref(raw)

  while (offset !== null && visited.size < XREF_SECTION_LIMIT && !visited.has(offset)) {
    visited.add(offset)

    const section = sectionAt(raw, offset)
    if (!section) break

    info ??= referenceIn(section.dict, 'Info')
    const rows = rowsIn(section)
    if (rows) {
      for (const [number, entry] of rows) {
        if (!entries.has(number)) entries.set(number, entry)
      }
    }

    offset = intIn(section.dict, 'Prev')
  }

  return { entries, info }
}

function lastStartXref(raw: string): number | null {
  const pattern = /startxref\s+(\d+)/g
  let match: RegExpExecArray | null
  let offset: number | null = null

  while ((match = pattern.exec(raw)) !== null) offset = Number(match[1])
  return offset
}

function sectionAt(raw: string, offset: number): PdfObject | null {
  const object = objectAt(raw, offset)
  if (object) return object

  /*
   * A classic table: its rows point at literal objects the scan above already
   * read, but its trailer still chains to an older section that may be a stream.
   */
  const region = raw.slice(offset, offset + 65536)
  if (!region.startsWith('xref')) return null

  const trailer = /trailer\s*<<([\s\S]{0,4000}?)>>/.exec(region)
  return trailer ? { dict: trailer[1], data: null } : null
}

const OBJECT_HEADER = /^\s*\d+\s+\d+\s+obj\b/

/** The object whose header sits at `offset`, dictionary and stream split. */
function objectAt(raw: string, offset: number): PdfObject | null {
  if (!Number.isInteger(offset) || offset < 0 || offset >= raw.length) return null

  const header = OBJECT_HEADER.exec(raw.slice(offset, offset + 64))
  if (!header) return null

  const bodyStart = offset + header[0].length
  const streamAt = raw.indexOf('stream', bodyStart)
  const endAt = raw.indexOf('endobj', bodyStart)
  const hasStream = streamAt >= 0 && (endAt < 0 || streamAt < endAt)
  const dictEnd = hasStream ? streamAt : endAt < 0 ? raw.length : endAt

  if (!hasStream) return { dict: raw.slice(bodyStart, dictEnd), data: null }

  const dataStart = skipEol(raw, streamAt + 'stream'.length)
  const dict = raw.slice(bodyStart, dictEnd)
  const length = intIn(dict, 'Length')

  if (length !== null && dataStart + length <= raw.length) {
    return { dict, data: Buffer.from(raw.slice(dataStart, dataStart + length), 'latin1') }
  }

  /* `/Length` indirect or absent: the terminator is the last usable boundary */
  const streamEnd = raw.indexOf('endstream', dataStart)
  if (streamEnd < 0) return null

  return {
    dict: raw.slice(bodyStart, dictEnd),
    data: Buffer.from(raw.slice(dataStart, streamEnd).replace(/\r?\n$/, ''), 'latin1'),
  }
}

function skipEol(raw: string, cursor: number): number {
  if (raw[cursor] === '\r') cursor += 1
  if (raw[cursor] === '\n') cursor += 1
  return cursor
}

/** The stream bytes, inflated when the only filter is Flate. */
function inflated(object: PdfObject): Buffer | null {
  if (!object.data) return null

  const filters = filterList(object.dict)
  if (filters.length === 0) return object.data
  /* a filter chain or an ASCII wrapper is out of scope: no metadata, no throw */
  if (filters.length !== 1 || filters[0] !== 'FlateDecode') return null

  try {
    return inflateSync(object.data, { maxOutputLength: STREAM_LIMIT })
  } catch {
    return null
  }
}

function filterList(dict: string): string[] {
  const match = /\/Filter\s*(\[[^\]]*\]|\/\w+)/.exec(dict)
  if (!match) return []

  return [...match[1].matchAll(/\/(\w+)/g)].map((name) => name[1])
}

/** `/DecodeParms` carries the predictor; nested, so it is read off the whole dict. */
function rowsIn(section: PdfObject): Map<number, XrefEntry> | null {
  const widths = intList(section.dict, 'W')
  if (!widths || widths.length !== 3) return null

  const rowLength = widths[0] + widths[1] + widths[2]
  if (rowLength <= 0) return null

  const predictor = intIn(section.dict, 'Predictor')
  if (predictor === 2) return null /* TIFF predictor: not written by PDF producers */

  const data = inflated(section)
  if (!data) return null

  const columns = intIn(section.dict, 'Columns') ?? rowLength
  const rows = predictor !== null && predictor >= 10 ? pngRows(data, columns) : data
  if (!rows || rows.length % rowLength !== 0) return null

  const indexes = intList(section.dict, 'Index') ?? [0, intIn(section.dict, 'Size') ?? 0]
  const entries = new Map<number, XrefEntry>()
  let row = 0

  for (let pair = 0; pair + 1 < indexes.length; pair += 2) {
    for (let index = 0; index < indexes[pair + 1]; index += 1) {
      const start = row * rowLength
      if (start + rowLength > rows.length) return entries

      const type = widths[0] === 0 ? 1 : uintAt(rows, start, widths[0])
      const second = uintAt(rows, start + widths[0], widths[1])

      entries.set(indexes[pair] + index, entryOf(type, second))
      row += 1
    }
  }

  return entries
}

function entryOf(type: number, second: number): XrefEntry {
  if (type === 1) return { type: 1, offset: second }
  if (type === 2) return { type: 2, streamNumber: second }
  return { type: 0 }
}

function uintAt(data: Buffer, offset: number, width: number): number {
  let value = 0
  for (let index = 0; index < width; index += 1) value = value * 256 + data[offset + index]
  return value
}

/**
 * `/DecodeParms << /Predictor 12 /Columns N >>` prefixes every row with a PNG
 * filter byte and stores deltas. pdf.js and most writers emit it, so skipping
 * it would misread every offset in the table.
 */
function pngRows(data: Buffer, columns: number): Buffer | null {
  if (columns <= 0) return null

  const rowLength = columns + 1
  if (data.length % rowLength !== 0) return null

  const count = data.length / rowLength
  const rows = Buffer.alloc(count * columns)
  let previous = Buffer.alloc(columns)

  for (let row = 0; row < count; row += 1) {
    const filter = data[row * rowLength]
    const source = row * rowLength + 1
    const target = row * columns

    for (let column = 0; column < columns; column += 1) {
      const value = data[source + column]
      const left = column > 0 ? rows[target + column - 1] : 0
      const up = previous[column]

      if (filter === 0) rows[target + column] = value
      else if (filter === 1) rows[target + column] = (value + left) & 0xff
      else if (filter === 2) rows[target + column] = (value + up) & 0xff
      else if (filter === 3) rows[target + column] = (value + ((left + up) >> 1)) & 0xff
      else if (filter === 4) {
        const upperLeft = column > 0 ? previous[column - 1] : 0
        rows[target + column] = (value + paeth(left, up, upperLeft)) & 0xff
      } else return null
    }

    previous = Buffer.from(rows.subarray(target, target + columns))
  }

  return rows
}

function paeth(left: number, up: number, upperLeft: number): number {
  const estimate = left + up - upperLeft
  const toLeft = Math.abs(estimate - left)
  const toUp = Math.abs(estimate - up)
  const toUpperLeft = Math.abs(estimate - upperLeft)

  if (toLeft <= toUp && toLeft <= toUpperLeft) return left
  if (toUp <= toUpperLeft) return up
  return upperLeft
}

function intIn(dict: string, key: string): number | null {
  const match = new RegExp(`/${key}\\s+(\\d+)(?!\\d)(?!\\s+\\d+\\s+R)`).exec(dict)
  return match ? Number(match[1]) : null
}

function intList(dict: string, key: string): number[] | null {
  const match = new RegExp(`/${key}\\s*\\[([\\d\\s]+)\\]`).exec(dict)
  if (!match) return null

  return (match[1].match(/\d+/g) ?? []).map(Number)
}

function referenceIn(dict: string, key: string): PdfReference | null {
  const match = new RegExp(`/${key}\\s+(\\d+)\\s+\\d+\\s+R`).exec(dict)
  return match ? { number: Number(match[1]) } : null
}

/** The Info dictionary, from a literal object or out of the object stream that holds it. */
function infoBlock(
  raw: string,
  entries: Map<number, XrefEntry>,
  info: PdfReference,
): string | null {
  const entry = entries.get(info.number)
  if (!entry || entry.type === 0) return null
  if (entry.type === 1) return objectAt(raw, entry.offset)?.dict ?? null

  const container = entries.get(entry.streamNumber)
  if (!container || container.type !== 1) return null

  const object = objectAt(raw, container.offset)
  return object ? objectInStream(object, info.number) : null
}

/**
 * An object stream opens with `/N` pairs of "object number, offset from /First";
 * the objects themselves follow at `/First`. Read only the one asked for.
 */
function objectInStream(object: PdfObject, number: number): string | null {
  const data = inflated(object)
  const count = intIn(object.dict, 'N')
  const first = intIn(object.dict, 'First')
  if (!data || count === null || first === null || first > data.length) return null

  const numbers = (data.toString('latin1', 0, first).match(/\d+/g) ?? []).map(Number)
  const pairs: { number: number; offset: number }[] = []
  for (let index = 0; index + 1 < numbers.length && pairs.length < count; index += 2) {
    pairs.push({ number: numbers[index], offset: numbers[index + 1] })
  }

  const position = pairs.findIndex((pair) => pair.number === number)
  if (position < 0) return null

  const start = first + pairs[position].offset
  const end = position + 1 < pairs.length ? first + pairs[position + 1].offset : data.length
  if (start >= end || start >= data.length) return null

  return data.toString('latin1', start, Math.min(end, data.length))
}

/**
 * When the Info object lives inside a compressed object stream there is no
 * literal `N G obj` to read. Fall back to object blocks that look like
 * document info (a producer/date next to the title) and skip outline entries.
 */
function candidateInfoBlocks(raw: string): string[] {
  const blocks: string[] = []
  const pattern = /\b\d+\s+\d+\s+obj\b([\s\S]{0,12000}?)endobj/g
  let match: RegExpExecArray | null

  while ((match = pattern.exec(raw)) !== null) {
    const block = match[1]
    if (!block.includes('/Title')) continue
    if (/\/(Dest|Parent|Next)\b/.test(block)) continue
    if (!/\/(Producer|CreationDate|ModDate|Creator)\b/.test(block)) continue

    blocks.push(block)
    if (blocks.length > 40) blocks.shift()
  }

  return blocks
}

function fieldInBlock(block: string, key: string): string | null {
  const pattern = new RegExp(`/${key}\\b`, 'g')
  let match: RegExpExecArray | null
  let found: string | null = null

  while ((match = pattern.exec(block)) !== null) {
    let cursor = match.index + match[0].length
    while (cursor < block.length && /\s/.test(block[cursor])) cursor += 1

    const value = pdfStringAt(block, cursor)
    if (!value) continue

    const text = cleanText(decodePdfBytes(value), 512)
    if (text) found = text
  }

  return found
}

function pdfStringAt(raw: string, start: number): Buffer | null {
  if (raw[start] === '(') return readLiteralString(raw, start)
  if (raw[start] === '<' && raw[start + 1] !== '<') return readHexString(raw, start)
  return null
}

function readLiteralString(raw: string, start: number): Buffer | null {
  const bytes: number[] = []
  let depth = 1
  let cursor = start + 1

  while (cursor < raw.length && depth > 0) {
    const char = raw[cursor]

    if (char === '\\') {
      const escaped = raw[cursor + 1]
      cursor += 2

      if (escaped === 'n') bytes.push(0x0a)
      else if (escaped === 'r') bytes.push(0x0d)
      else if (escaped === 't') bytes.push(0x09)
      else if (escaped === 'b') bytes.push(0x08)
      else if (escaped === 'f') bytes.push(0x0c)
      else if (escaped === '\r') {
        if (raw[cursor] === '\n') cursor += 1
      } else if (escaped === '\n') {
        /* line continuation */
      } else if (escaped !== undefined && escaped >= '0' && escaped <= '7') {
        let octal = escaped
        while (octal.length < 3 && raw[cursor] >= '0' && raw[cursor] <= '7') {
          octal += raw[cursor]
          cursor += 1
        }
        bytes.push(Number.parseInt(octal, 8) & 0xff)
      } else if (escaped !== undefined) {
        bytes.push(escaped.charCodeAt(0) & 0xff)
      }
      continue
    }

    cursor += 1
    if (char === '(') {
      depth += 1
    } else if (char === ')') {
      depth -= 1
      if (depth === 0) break
    }
    if (depth > 0) bytes.push(char.charCodeAt(0) & 0xff)
  }

  return depth === 0 ? Buffer.from(bytes) : null
}

function readHexString(raw: string, start: number): Buffer | null {
  let hex = ''
  let cursor = start + 1

  while (cursor < raw.length && raw[cursor] !== '>') {
    const char = raw[cursor]
    if (/[0-9a-f]/i.test(char)) hex += char
    cursor += 1
  }
  if (cursor >= raw.length) return null
  if (hex.length % 2 === 1) hex += '0'

  return Buffer.from(hex, 'hex')
}

function decodePdfBytes(bytes: Buffer): string {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2))
  }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  }
  return bytes.toString('latin1')
}

type XmpMetadata = Pick<ExtractedMetadata, 'title' | 'authors' | 'subjects' | 'language'>

function readXmp(raw: string): XmpMetadata {
  const result: XmpMetadata = { title: null, authors: [], subjects: [], language: null }
  if (!raw.includes('xpacket') && !raw.includes('dc:title')) return result

  /* the packet is UTF-8; the scan window was decoded as latin1 to stay byte-safe */
  const text = Buffer.from(raw, 'latin1').toString('utf8')

  result.title = cleanText(xmpList(text, 'title')[0] ?? null, 512)
  result.authors = xmpList(text, 'creator')
    .map((value) => cleanText(value, 256))
    .filter((value): value is string => Boolean(value))
    .slice(0, 5)
  result.subjects = xmpList(text, 'subject')
    .map((value) => cleanText(value, 120))
    .filter((value): value is string => Boolean(value))
    .slice(0, 20)
  result.language = cleanText(xmpList(text, 'language')[0] ?? null, 16)

  return result
}

function xmpList(text: string, tag: string): string[] {
  const block = new RegExp(`<dc:${tag}[^>]*>([\\s\\S]{0,4000}?)</dc:${tag}>`, 'i').exec(text)
  if (!block) return []

  return [...block[1].matchAll(/<rdf:li[^>]*>([\s\S]{0,2000}?)<\/rdf:li>/gi)]
    .map((match) => decodeEntities(match[1]).trim())
    .filter(Boolean)
}
