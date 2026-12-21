/**
 * Covers already on disk, brought under the cap (ADR-0052).
 *
 * The cap is applied where a cover is *written*, so a library imported before it
 * existed still serves the file the publisher shipped — and still renders the
 * speckle. This is the one pass that fixes them: every stored jacket over
 * `COVER_MAX_EDGE` is scaled down, re-encoded and re-pointed, and the row's
 * `cover_version` moves so the client's `?v=` (and the browser's HTTP cache)
 * cannot answer with the old pixels.
 *
 * It rewrites the database, so it is boring on purpose: per book, the new files
 * are written before the row points at them, and the files they replaced are
 * removed only after the row moved. Like every other write here, the row says
 * which file is the cover, never the reverse — and the row is re-read through
 * the update itself, because this pass runs while the server is serving
 * (ADR-0075).
 */
import { createHash, randomUUID } from 'node:crypto'
import { readFile, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { fitCover } from '../import/cover.ts'
import { imageType } from '../import/image.ts'
import type { Db } from '../db.ts'
import type { CoverImage } from '../import/types.ts'
import { referencedPaths } from './orphans.ts'
import {
  absolutePath,
  coverRelativePath,
  customCoverRelativePath,
  replaceBytes,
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
  /** books whose cover columns moved under the pass, and were left alone */
  skipped: number
  /** bytes the capped covers now occupy, for the line a maintenance run prints */
  bytes: number
  /** files this pass wanted gone and could not remove; `npm run gc` reclaims them */
  leftovers: string[]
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

  const report: BackfillReport = {
    scanned: rows.length,
    capped: 0,
    untouched: 0,
    skipped: 0,
    bytes: 0,
    leftovers: [],
  }

  type Pair = { cover_path: string | null; custom_cover_path: string | null }

  /** The pair a row names right now, which is what the pass must not overwrite blind. */
  function currentPair(id: number): Pair | null {
    const row = db
      .prepare('select cover_path, custom_cover_path from book where id = ?')
      .get(id) as Pair | undefined
    return row ?? null
  }

  /** One row's two cover files: a rewrite is capped, anything kept is untouched. */
  function tally(row: Row, stored: CoverImage | null, custom: CoverImage | null): void {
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
  }

  /**
   * Points the row at what this pass wrote — but only if it still names the pair
   * that was read. The pass is live: the owner's own upload can land in the
   * window between the read and this write, and an unconditional update would put
   * the old picture back under a fresh version, so the shelf redraws the jacket
   * the owner replaced. `is` is SQLite's null-safe comparison, which is what a
   * column that may be null needs.
   */
  function repoint(
    row: Row,
    storedPath: string | null,
    customPath: string | null,
    storedMime: string | null,
    customMime: string | null,
  ): boolean {
    const result = db
      .prepare(
        `update book
            set cover_path = ?, cover_mime = coalesce(?, cover_mime),
                custom_cover_path = ?, custom_cover_mime = coalesce(?, custom_cover_mime),
                cover_version = cover_version + 1, updated_at = ?
          where id = ? and cover_path is ? and custom_cover_path is ?`,
      )
      .run(
        storedPath,
        storedMime,
        customPath,
        customMime,
        Date.now(),
        row.id,
        row.cover_path,
        row.custom_cover_path,
      )
    return result.changes > 0
  }

  /**
   * Removes files this pass replaced or took back, but never a path a row can
   * name while it does it. The pass runs beside a live server, so an owner
   * upload between the repoint and this cleanup can point the row back at the
   * file being removed: each candidate is staged in `tmp/`, the table is read
   * again, and a path a row now names is renamed back before the rest are
   * unlinked — the same two-phase rule `reclaimOrphans` follows (ADR-0075).
   */
  async function discardFiles(relatives: Array<string | null>): Promise<string[]> {
    const failures: string[] = []
    const staged: Array<{ relative: string; staged: string }> = []

    for (const relative of new Set(
      relatives.filter((value): value is string => Boolean(value)),
    )) {
      const stagedPath = join(storage.tmpDir, `cap-${randomUUID()}`)
      try {
        await rename(absolutePath(storage, relative), stagedPath)
        staged.push({ relative, staged: stagedPath })
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        /* a missing file is already the desired state */
        if (code !== 'ENOENT') failures.push(relative)
      }
    }

    const referenced = referencedPaths(db)
    for (const entry of staged) {
      if (referenced.has(entry.relative)) {
        try {
          await rename(entry.staged, absolutePath(storage, entry.relative))
        } catch {
          failures.push(entry.relative)
        }
        continue
      }

      try {
        await unlink(entry.staged)
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code !== 'ENOENT') failures.push(entry.relative)
      }
    }

    return failures
  }

  for (const row of rows) {
    const stored = await cap(await readCover(storage, row.cover_path), force)
    const custom = await cap(await readCover(storage, row.custom_cover_path), force)

    const storedPath = stored ? coverRelativePath(row.hash, stored.extension) : row.cover_path
    const customPath = custom
      ? customCoverRelativePath(row.hash, digest(custom.data), custom.extension)
      : row.custom_cover_path

    /* the files this pass has bytes for, and only those: a path that did not
       move is the file just written over itself */
    const writes = [
      stored && storedPath ? { path: storedPath, data: stored.data } : null,
      custom && customPath ? { path: customPath, data: custom.data } : null,
    ].filter((write): write is { path: string; data: Buffer } => write !== null)

    if (writes.length === 0) {
      /* everything this row has is inside the cap, or the disk lost it */
      tally(row, stored, custom)
      continue
    }

    if (dryRun) {
      /* what a live run would do; asking is not allowed to write, so it cannot
         see a row that moves either */
      tally(row, stored, custom)
      continue
    }

    /* The rows were listed before the files were read, and reading and capping
       them are awaits. A jacket that moved in that window is not this pass's to
       rewrite: an edit form, an upload, a delete all take the columns. */
    const pair = currentPair(row.id)
    const moved =
      !pair ||
      pair.cover_path !== row.cover_path ||
      pair.custom_cover_path !== row.custom_cover_path
    if (moved) {
      report.skipped += 1
      continue
    }

    for (const write of writes) await replaceBytes(storage, write.path, write.data)

    if (!repoint(row, storedPath, customPath, stored?.mime ?? null, custom?.mime ?? null)) {
      report.skipped += 1
      /* The columns moved under the write. What was written is a capped copy of
         a picture the row may no longer name, so remove only what no row names
         once the candidates are staged out of the way. */
      report.leftovers.push(...(await discardFiles(writes.map((write) => write.path))))
      continue
    }

    tally(row, stored, custom)

    report.leftovers.push(
      ...(await discardFiles([
        stored && row.cover_path !== storedPath ? row.cover_path : null,
        custom && row.custom_cover_path !== customPath ? row.custom_cover_path : null,
      ])),
    )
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
