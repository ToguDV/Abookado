/**
 * Covers already on disk, brought under the cap (ADR-0052).
 *
 * The cap is applied where a cover is *written*, so a library imported before it
 * existed still serves the file the publisher shipped — and still renders the
 * speckle. This is the one pass that fixes them: every stored jacket over
 * `COVER_MAX_EDGE` is scaled down, re-encoded and re-pointed, and the row's
 * `cover_version` moves so the client's `?v=` (and the worker's cache) cannot
 * answer with the old pixels.
 *
 * It rewrites the database, so it is boring on purpose: per book, the new files
 * are written before the row points at them, and the files they replaced are
 * removed only after the row moved. Like every other write here, the row says
 * which file is the cover, never the reverse.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fitCover } from '../import/cover.ts'
import { imageType } from '../import/image.ts'
import type { Db } from '../db.ts'
import type { CoverImage } from '../import/types.ts'
import {
  absolutePath,
  coverRelativePath,
  customCoverRelativePath,
  removeFiles,
  writeBytes,
  type Storage,
} from './storage.ts'

type Row = {
  id: number
  hash: string
  cover_path: string | null
  custom_cover_path: string | null
}

export type BackfillReport = {
  /** books with at least one stored cover */
  scanned: number
  /** cover files that were rewritten */
  capped: number
  /** cover files that were already small enough, unreadable, or gone from disk */
  untouched: number
  /** bytes the capped covers now occupy, for the line a maintenance run prints */
  bytes: number
}

/**
 * Every cover in the library, capped. A dry run measures and writes nothing;
 * `force` re-encodes the ones already inside the cap too, which is what a
 * library capped under an older encoder needs — and costs a generation of JPEG
 * loss, so it is for a policy change, not a routine.
 */
export async function capStoredCovers(options: {
  db: Db
  storage: Storage
  dryRun?: boolean
  force?: boolean
}): Promise<BackfillReport> {
  const { db, storage, dryRun = false, force = false } = options
  const rows = db
    .prepare(
      `select id, hash, cover_path, custom_cover_path from book
        where cover_path is not null or custom_cover_path is not null
        order by id`,
    )
    .all() as Row[]

  const report: BackfillReport = { scanned: rows.length, capped: 0, untouched: 0, bytes: 0 }

  for (const row of rows) {
    const stored = await cap(await readCover(storage, row.cover_path), force)
    const custom = await cap(await readCover(storage, row.custom_cover_path), force)

    for (const [before, after] of [
      [row.cover_path, stored],
      [row.custom_cover_path, custom],
    ] as const) {
      if (!before) continue
      if (after) {
        report.capped += 1
        report.bytes += after.data.length
      } else {
        report.untouched += 1
      }
    }

    if (!stored && !custom) continue

    const storedPath = stored ? coverRelativePath(row.hash, stored.extension) : row.cover_path
    const customPath = custom
      ? customCoverRelativePath(row.hash, digest(custom.data), custom.extension)
      : row.custom_cover_path

    if (dryRun) continue

    if (stored && storedPath) await writeBytes(storage, storedPath, stored.data)
    if (custom && customPath) await writeBytes(storage, customPath, custom.data)

    db.prepare(
      `update book
          set cover_path = ?, cover_mime = coalesce(?, cover_mime),
              custom_cover_path = ?, custom_cover_mime = coalesce(?, custom_cover_mime),
              cover_version = cover_version + 1, updated_at = ?
        where id = ?`,
    ).run(
      storedPath,
      stored?.mime ?? null,
      customPath,
      custom?.mime ?? null,
      Date.now(),
      row.id,
    )

    /* the bytes this pass replaced, and only those: a path that did not move is
       the file just written over itself */
    await removeFiles(storage, [
      stored && row.cover_path !== storedPath ? row.cover_path : null,
      custom && row.custom_cover_path !== customPath ? row.custom_cover_path : null,
    ])
  }

  return report
}

function digest(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

async function readCover(storage: Storage, path: string | null): Promise<Buffer | null> {
  if (!path) return null
  try {
    return await readFile(absolutePath(storage, path))
  } catch {
    /* a cover the disk lost is not this pass's problem */
    return null
  }
}

/**
 * The capped bytes — or `null` when the stored file is already what it should
 * be. `fitCover` hands back the very same `Buffer` when it accepts an image, so
 * identity is the signal, the same one the route relies on.
 */
async function cap(data: Buffer | null, force: boolean): Promise<CoverImage | null> {
  if (!data) return null

  const type = imageType(data)
  if (!type) return null

  const fitted = await fitCover({ data, mime: type.mime, extension: type.extension }, { force })
  return fitted.data === data ? null : fitted
}
