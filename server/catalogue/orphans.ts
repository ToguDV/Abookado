/**
 * The blobs no row names (ADR-0075).
 *
 * The data directory is meant to be exactly the library (`docs/ARCHITECTURE.md`).
 * Two things break that without leaving a trace: a `DELETE` commits its
 * transaction and only then unlinks, and the unlink can fail on a volume that
 * turned read-only; a crash can land in the same window. Nothing in the server
 * looks, so the bytes stay for ever — on a 2 GB VPS a few large PDFs are the
 * difference between an import that works and one that answers `ENOSPC`.
 *
 * This is the pass that looks, and it is the other half of `removeFiles`
 * reporting what it could not remove. The table stays the authority: a file it
 * does not name is garbage, and `--delete` only takes one that is old enough to
 * not be an upload in flight.
 */
import { readdir, stat } from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import type { Db } from '../db.ts'
import { absolutePath, type Storage } from './storage.ts'

export type OrphanBlob = {
  /** POSIX-relative, the way `book` stores a path */
  path: string
  bytes: number
  modifiedAt: number
}

export type OrphanReport = {
  /** files found under `books/` and `covers/` */
  scanned: number
  orphans: OrphanBlob[]
  /** what those files occupy together */
  bytes: number
}

/**
 * An import renames its bytes into place and inserts the row after, so a blob
 * younger than this may be a book that is not committed yet. A pass that reads
 * the table and then unlinks would take that book's file away; the window it
 * actually guards is milliseconds, so anything this generous is slack.
 */
export const ORPHAN_MIN_AGE_MS = 15 * 60 * 1000

/** Whether a listed blob is old enough that no import can still own it. */
export function reclaimable(blob: OrphanBlob, now = Date.now()): boolean {
  return now - blob.modifiedAt >= ORPHAN_MIN_AGE_MS
}

export async function findOrphans(options: { db: Db; storage: Storage }): Promise<OrphanReport> {
  const { db, storage } = options

  const rows = db.prepare('select path, cover_path, custom_cover_path from book').all() as Array<{
    path: string
    cover_path: string | null
    custom_cover_path: string | null
  }>

  const referenced = new Set<string>()
  for (const row of rows) {
    for (const path of [row.path, row.cover_path, row.custom_cover_path]) {
      if (path) referenced.add(path)
    }
  }

  const found = [
    ...(await listFiles(storage, storage.booksDir, 'books')),
    ...(await listFiles(storage, storage.coversDir, 'covers')),
  ]

  const orphans = found
    .filter((file) => !referenced.has(file.path))
    .sort((left, right) => left.path.localeCompare(right.path))

  return {
    scanned: found.length,
    orphans,
    bytes: orphans.reduce((sum, file) => sum + file.bytes, 0),
  }
}

/** Every file under one of the two roots, by the path a row would store. */
async function listFiles(storage: Storage, dir: string, prefix: string): Promise<OrphanBlob[]> {
  const entries = (await readdir(dir, { withFileTypes: true }).catch(() => [])) as Dirent[]
  const files: OrphanBlob[] = []

  for (const entry of entries) {
    const path = `${prefix}/${entry.name}`
    if (entry.isDirectory()) {
      files.push(...(await listFiles(storage, absolutePath(storage, path), path)))
      continue
    }
    if (!entry.isFile()) continue

    const stats = await stat(absolutePath(storage, path)).catch(() => null)
    if (!stats) continue
    files.push({ path, bytes: stats.size, modifiedAt: stats.mtimeMs })
  }

  return files
}
