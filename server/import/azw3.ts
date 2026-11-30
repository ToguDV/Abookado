import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { cleanText } from './text.ts'
import { emptyMetadata, type ExtractedMetadata } from './types.ts'

/**
 * AZW3/KF8: a PalmDB container whose first record holds a MOBI header and an
 * EXTH block. Title is the full name (overridden by EXTH 503), author is EXTH
 * 100 (may repeat), subject is EXTH 105.
 *
 * No dependency: the offsets are fixed and documented, and a malformed file
 * simply yields no metadata instead of breaking the import.
 */
const RECORD0_LIMIT = 2 * 1024 * 1024
const EXTH_AUTHOR = 100
const EXTH_SUBJECT = 105
const EXTH_UPDATED_TITLE = 503
const EXTH_LANGUAGE = 524

export function readAzw3Metadata(path: string): ExtractedMetadata {
  const fd = openSync(path, 'r')

  try {
    const palm = readAt(fd, 0, 78)
    if (palm.length < 78) return emptyMetadata()
    if (palm.toString('latin1', 60, 68) !== 'BOOKMOBI') return emptyMetadata()

    const recordCount = palm.readUInt16BE(76)
    if (recordCount < 1) return emptyMetadata()

    const record0Offset = readAt(fd, 78, 8).readUInt32BE(0)
    const record0 = readAt(fd, record0Offset, RECORD0_LIMIT)
    if (record0.length < 16 || record0.toString('latin1', 16, 20) !== 'MOBI') return emptyMetadata()

    const headerLength = record0.readUInt32BE(20)
    if (headerLength < 116 || 16 + headerLength > record0.length) return emptyMetadata()

    const encoding = record0.readUInt32BE(28)
    const decode = (bytes: Buffer) =>
      encoding === 65001 ? bytes.toString('utf8') : bytes.toString('latin1')

    const nameOffset = record0.readUInt32BE(16 + 0x44)
    const nameLength = record0.readUInt32BE(16 + 0x48)
    const fullName =
      nameOffset + nameLength <= record0.length
        ? decode(record0.subarray(nameOffset, nameOffset + nameLength))
        : null

    const exth = readExth(record0, headerLength, decode)

    return {
      title: cleanText(exth.updatedTitle ?? fullName, 512),
      authors: exth.authors,
      subjects: exth.subjects,
      /* filled in by `extractMetadata`: the rule table lives one level up */
      genres: [],
      language: cleanText(exth.language, 16),
      cover: null,
    }
  } finally {
    closeSync(fd)
  }
}

type Exth = {
  authors: string[]
  subjects: string[]
  updatedTitle: string | null
  language: string | null
}

function readExth(
  record0: Buffer,
  headerLength: number,
  decode: (bytes: Buffer) => string,
): Exth {
  const result: Exth = { authors: [], subjects: [], updatedTitle: null, language: null }
  const start = 16 + headerLength

  const flags = record0.readUInt32BE(16 + 0x70)
  if ((flags & 0x40) === 0) return result
  if (start + 12 > record0.length || record0.toString('latin1', start, start + 4) !== 'EXTH') {
    return result
  }

  const blockLength = record0.readUInt32BE(start + 4)
  const count = record0.readUInt32BE(start + 8)
  const end = Math.min(record0.length, start + blockLength)
  let cursor = start + 12

  for (let index = 0; index < count; index += 1) {
    if (cursor + 8 > end) break

    const type = record0.readUInt32BE(cursor)
    const length = record0.readUInt32BE(cursor + 4)
    if (length < 8 || cursor + length > end) break

    const value = decode(record0.subarray(cursor + 8, cursor + length))

    if (type === EXTH_AUTHOR) {
      const author = cleanText(value, 256)
      if (author) result.authors.push(author)
    } else if (type === EXTH_SUBJECT) {
      const subject = cleanText(value, 120)
      if (subject) result.subjects.push(subject)
    } else if (type === EXTH_UPDATED_TITLE) {
      result.updatedTitle = value
    } else if (type === EXTH_LANGUAGE) {
      result.language = value
    }

    cursor += length
  }

  return result
}

function readAt(fd: number, position: number, length: number): Buffer {
  const size = fstatSync(fd).size
  const available = Math.max(0, Math.min(length, size - position))
  const buffer = Buffer.alloc(available)
  if (available > 0) readSync(fd, buffer, 0, available, position)
  return buffer
}
