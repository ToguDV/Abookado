import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import type { BookFormat } from '../../shared/books.ts'
import { readAzw3Metadata } from './azw3.ts'
import { readEpubMetadata } from './epub.ts'
import { genresFromSubjects } from './genres.ts'
import { readPdfMetadata } from './pdf.ts'
import { cleanText, uniqueNames } from './text.ts'
import { emptyMetadata, type ExtractedMetadata } from './types.ts'
import { closeZip, openZip, readZipEntry } from './zip.ts'

/**
 * Format comes from the bytes, never from the name or the declared MIME type.
 * `null` means "not a library format" and the upload is rejected.
 */
export function detectFormat(path: string): BookFormat | null {
  const head = readHead(path, 80)
  if (head.length < 4) return null

  if (head.toString('latin1', 0, 5) === '%PDF-') return 'pdf'
  if (head.length >= 68 && head.toString('latin1', 60, 68) === 'BOOKMOBI') return 'azw3'

  if (head[0] === 0x50 && head[1] === 0x4b) {
    let archive: ReturnType<typeof openZip> | null = null
    try {
      archive = openZip(path)
      const mimetype = readZipEntry(archive, 'mimetype', 128)
      if (mimetype?.toString('utf8').trim() === 'application/epub+zip') return 'epub'
    } catch {
      return null
    } finally {
      if (archive) closeZip(archive)
    }
  }

  return null
}

/**
 * Never throws: a file whose metadata cannot be read still belongs in the
 * library. `title === null` tells the caller to use the file name and flag it
 * for review.
 */
export function extractMetadata(path: string, format: BookFormat): ExtractedMetadata {
  try {
    const raw =
      format === 'epub'
        ? readEpubMetadata(path)
        : format === 'pdf'
          ? readPdfMetadata(path)
          : readAzw3Metadata(path)

    const subjects = uniqueNames(
      raw.subjects.map((subject) => cleanText(subject, 120)),
      20,
    )

    return {
      title: cleanText(raw.title, 512),
      authors: uniqueNames(
        raw.authors.map((author) => cleanText(author, 200)),
        5,
      ),
      subjects,
      /* the closed set, derived here; the subjects themselves stay file text */
      genres: genresFromSubjects(subjects),
      language: cleanText(raw.language, 16),
      cover: raw.cover,
    }
  } catch {
    return emptyMetadata()
  }
}

function readHead(path: string, length: number): Buffer {
  const fd = openSync(path, 'r')

  try {
    const size = fstatSync(fd).size
    const buffer = Buffer.alloc(Math.min(length, size))
    readSync(fd, buffer, 0, buffer.length, 0)
    return buffer
  } finally {
    closeSync(fd)
  }
}
