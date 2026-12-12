#!/usr/bin/env node
/**
 * Reclaims the blobs no row names (ADR-0075).
 *
 *   npm run gc              # list the files under books/ and covers/ nothing points at
 *   npm run gc -- --delete  # remove them
 *
 * A delete commits its row first and unlinks after, and an unlink can fail on a
 * volume that turned read-only; a crash can land in the same window. Until this
 * pass existed nothing ever looked, so those bytes were a leak that ended in an
 * import answering `ENOSPC`.
 *
 * It reports by default: the table is the authority, but a file the table does
 * not name is only garbage if nothing is importing, which is why `--delete`
 * leaves a blob younger than `ORPHAN_MIN_AGE_MS` alone. Run it with the server
 * stopped when you want the list to be exactly the library.
 */
import { findOrphans, reclaimable } from '../catalogue/orphans.ts'
import { createStorage, removeFiles } from '../catalogue/storage.ts'
import { loadConfig } from '../config.ts'
import { openDatabase } from '../db.ts'

function kb(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} kB`
}

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--help') || args.includes('-h')) {
    console.log('usage: npm run gc -- [--delete]')
    return
  }

  const unknown = args.filter((arg) => arg !== '--delete')
  if (unknown.length > 0) throw new Error(`unknown argument: ${unknown[0]}`)

  const config = loadConfig()
  const db = openDatabase(config.databasePath)
  const storage = createStorage(config.dataDir)

  try {
    const report = await findOrphans({ db, storage })

    for (const orphan of report.orphans) {
      console.log(`${orphan.path}  ${kb(orphan.bytes)}`)
    }

    if (!args.includes('--delete')) {
      console.log(
        `${report.orphans.length} orphaned of ${report.scanned} stored files ` +
          `— ${kb(report.bytes)} reclaimable; run it again with --delete`,
      )
      return
    }

    const now = Date.now()
    const doomed = report.orphans.filter((orphan) => reclaimable(orphan, now))
    const young = report.orphans.length - doomed.length

    const failures = await removeFiles(
      storage,
      doomed.map((orphan) => orphan.path),
    )

    console.log(
      `removed ${doomed.length - failures.length} orphaned files ` +
        `— ${kb(doomed.reduce((sum, orphan) => sum + orphan.bytes, 0))} back`,
    )
    if (young > 0) {
      console.log(`${young} left alone: new enough to be an import still landing`)
    }
    for (const failure of failures) {
      console.log(`could not remove ${failure.path} (${failure.code})`)
    }
  } finally {
    db.close()
  }
}

main().catch((error: unknown) => {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
