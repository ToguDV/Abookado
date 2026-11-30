import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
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

export function readPdfMetadata(path: string): ExtractedMetadata {
  const raw = readWindows(path)
  const info = readInfo(raw)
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

function readWindows(path: string): string {
  const fd = openSync(path, 'r')

  try {
    const size = fstatSync(fd).size
    if (size <= WHOLE_FILE_LIMIT) return readText(fd, 0, size)

    return `${readText(fd, 0, HEAD_BYTES)}\n${readText(fd, size - TAIL_BYTES, TAIL_BYTES)}`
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
 */
function readInfo(raw: string): InfoFields {
  const declared = readDeclaredInfo(raw)
  if (declared.title && declared.author) return declared

  const result: InfoFields = { ...declared }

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
