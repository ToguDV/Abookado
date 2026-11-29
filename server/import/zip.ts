import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'

/**
 * A read-only ZIP reader, just enough for EPUB: locate the central directory,
 * then decompress the entries we ask for. No dependencies, no whole-file
 * buffer — a 65 MB EPUB costs the OPF (a few KB) and the cover (≤ 3 MB).
 *
 * Unsupported on purpose: ZIP64, encryption, compression methods other than
 * stored/deflate. EPUBs are plain ZIPs; anything else is rejected, not guessed.
 */
const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50
const EOCD_MIN_SIZE = 22
const MAX_COMMENT = 0xffff
const MAX_CENTRAL_DIRECTORY = 16 * 1024 * 1024

type ZipEntry = {
  name: string
  method: number
  flags: number
  compressedSize: number
  size: number
  localOffset: number
}

export type ZipArchive = {
  fd: number
  entries: Map<string, ZipEntry>
}

function normalizeName(name: string): string {
  return name.replace(/\\/g, '/').replace(/^\.\//, '')
}

export function openZip(path: string): ZipArchive {
  const fd = openSync(path, 'r')

  try {
    const size = fstatSync(fd).size
    if (size < EOCD_MIN_SIZE) throw new Error('zip: file too small')

    const tailLength = Math.min(size, EOCD_MIN_SIZE + MAX_COMMENT)
    const tail = Buffer.alloc(tailLength)
    readSync(fd, tail, 0, tailLength, size - tailLength)

    let eocd = -1
    for (let offset = tail.length - EOCD_MIN_SIZE; offset >= 0; offset -= 1) {
      if (tail.readUInt32LE(offset) === EOCD_SIGNATURE) {
        eocd = offset
        break
      }
    }
    if (eocd < 0) throw new Error('zip: no end of central directory')

    const count = tail.readUInt16LE(eocd + 10)
    const directorySize = tail.readUInt32LE(eocd + 12)
    const directoryOffset = tail.readUInt32LE(eocd + 16)

    if (count === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
      throw new Error('zip: zip64 is not supported')
    }
    if (directorySize > MAX_CENTRAL_DIRECTORY) throw new Error('zip: central directory too large')
    if (directoryOffset + directorySize > size) throw new Error('zip: central directory out of bounds')

    const directory = Buffer.alloc(directorySize)
    readSync(fd, directory, 0, directorySize, directoryOffset)

    const entries = new Map<string, ZipEntry>()
    let cursor = 0

    for (let index = 0; index < count; index += 1) {
      if (cursor + 46 > directory.length) throw new Error('zip: truncated central directory')
      if (directory.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) {
        throw new Error('zip: bad central directory entry')
      }

      const nameLength = directory.readUInt16LE(cursor + 28)
      const extraLength = directory.readUInt16LE(cursor + 30)
      const commentLength = directory.readUInt16LE(cursor + 32)
      const name = directory.toString('utf8', cursor + 46, cursor + 46 + nameLength)

      entries.set(normalizeName(name), {
        name,
        flags: directory.readUInt16LE(cursor + 8),
        method: directory.readUInt16LE(cursor + 10),
        compressedSize: directory.readUInt32LE(cursor + 20),
        size: directory.readUInt32LE(cursor + 24),
        localOffset: directory.readUInt32LE(cursor + 42),
      })

      cursor += 46 + nameLength + extraLength + commentLength
    }

    return { fd, entries }
  } catch (error) {
    closeSync(fd)
    throw error
  }
}

export function readZipEntry(
  archive: ZipArchive,
  name: string,
  maxBytes: number,
): Buffer | null {
  const entry = archive.entries.get(normalizeName(name))
  if (!entry) return null

  if (entry.flags & 0x1) throw new Error('zip: encrypted entry')
  if (entry.size > maxBytes || entry.compressedSize > maxBytes) {
    throw new Error('zip: entry too large')
  }

  const header = Buffer.alloc(30)
  readSync(archive.fd, header, 0, 30, entry.localOffset)
  if (header.readUInt32LE(0) !== LOCAL_SIGNATURE) throw new Error('zip: bad local header')

  const dataOffset =
    entry.localOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28)

  const compressed = Buffer.alloc(entry.compressedSize)
  const read = readSync(archive.fd, compressed, 0, compressed.length, dataOffset)
  if (read !== compressed.length) throw new Error('zip: truncated entry')

  if (entry.method === 0) {
    if (compressed.length !== entry.size) throw new Error('zip: stored size mismatch')
    return compressed
  }
  if (entry.method === 8) {
    return inflateRawSync(compressed, { maxOutputLength: Math.max(1, entry.size) })
  }

  throw new Error(`zip: unsupported compression method ${entry.method}`)
}

export function closeZip(archive: ZipArchive): void {
  closeSync(archive.fd)
}
