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
import { randomUUID } from 'node:crypto'
import { readdir, rename, stat, unlink } from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import { join } from 'node:path'
import type { Db } from '../db.ts'
import { absolutePath, type RemoveFailure, type Storage } from './storage.ts'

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

/** Every path a row names, read fresh: the table is the authority. */
export function referencedPaths(db: Db): Set<string> {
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
  return referenced
}

export async function findOrphans(options: { db: Db; storage: Storage }): Promise<OrphanReport> {
  const { db, storage } = options
  const referenced = referencedPaths(db)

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

export type ReclaimResult = {
  /** blobs whose bytes this pass unlinked */
  removed: number
  /** what those blobs occupied */
  bytes: number
  /** staged, then found named by a row and put back */
  claimed: number
  /** left alone because the blob is too new to be garbage */
  young: number
  failures: RemoveFailure[]
}

/**
 * Deletes the blobs no row names, and never a path a row can name while it does
 * it.
 *
 * `--delete` cannot act on the list it just read: an import renames its bytes
 * into place and inserts the row after, so a pass that reads the table and then
 * unlinks takes away the file of a book that was committed in between — and
 * because uploads dedupe by hash, that book could not be re-uploaded to repair
 * it. Two phases make the unlink independent of that race: each candidate is
 * first *renamed* into `tmp/` (which takes nothing away from a path that is not
 * ours to keep), then the table is read again, then a blob a row now names is
 * renamed back and only the rest are unlinked. A row that commits after the
 * second read is safe too, because the path it names is already free for its
 * own bytes (ADR-0075).
 */
export async function reclaimOrphans(options: {
  db: Db
  storage: Storage
  now?: number
}): Promise<ReclaimResult> {
  const { db, storage } = options
  const now = options.now ?? Date.now()

  const report = await findOrphans({ db, storage })
  const doomed = report.orphans.filter((orphan) => reclaimable(orphan, now))
  let young = report.orphans.length - doomed.length
  const failures: RemoveFailure[] = []

  const staged: Array<{ orphan: OrphanBlob; staged: string }> = []
  for (const orphan of doomed) {
    const target = absolutePath(storage, orphan.path)
    const stats = await stat(target).catch(() => null)
    /* gone between the listing and now: there is nothing of ours to reclaim */
    if (stats === null) continue

    /* the age guard is re-read here too: an import landing over bytes that were
       old a moment ago must not lose them either */
    if (!reclaimable({ ...orphan, modifiedAt: stats.mtimeMs }, now)) {
      young += 1
      continue
    }

    const stagedPath = join(storage.tmpDir, `gc-${randomUUID()}`)
    try {
      await rename(target, stagedPath)
      staged.push({ orphan: { ...orphan, bytes: stats.size }, staged: stagedPath })
    } catch (error) {
      failures.push({ path: orphan.path, code: (error as NodeJS.ErrnoException).code ?? 'unknown' })
    }
  }

  /* the re-read, now that the candidates' paths are free */
  const referenced = referencedPaths(db)
  let claimed = 0
  let removed = 0
  let bytes = 0

  for (const entry of staged) {
    if (referenced.has(entry.orphan.path)) {
      claimed += 1
      await rename(entry.staged, absolutePath(storage, entry.orphan.path)).catch(
        (error: NodeJS.ErrnoException) => {
          failures.push({ path: entry.orphan.path, code: error.code ?? 'unknown' })
        },
      )
      continue
    }

    try {
      await unlink(entry.staged)
      removed += 1
      bytes += entry.orphan.bytes
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      /* already gone is the outcome this pass wanted */
      if (code === 'ENOENT') {
        removed += 1
        bytes += entry.orphan.bytes
        continue
      }
      failures.push({ path: entry.orphan.path, code: code ?? 'unknown' })
    }
  }

  return { removed, bytes, claimed, young, failures }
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
