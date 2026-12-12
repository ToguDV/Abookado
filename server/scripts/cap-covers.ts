#!/usr/bin/env node
/**
 * Caps the covers already in the library (ADR-0052).
 *
 *   npm run covers:cap              # scale every jacket over 1200 px, rewrite the rows
 *   npm run covers:cap -- --dry-run # say what would change, write nothing
 *   npm run covers:cap -- --force   # re-encode every cover, even the small ones
 *
 * A book imported before the cap keeps the file the publisher shipped, and a
 * 2100 px PNG is point-sampled into speckle by a browser without a usable GPU.
 * New imports are capped as they arrive; this is the pass for the shelf that was
 * already there. It is safe to run twice: a cover inside the cap is left alone.
 */
import { loadConfig } from '../config.ts'
import { capStoredCovers } from '../catalogue/backfill.ts'
import { createStorage } from '../catalogue/storage.ts'
import { openDatabase } from '../db.ts'

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--help') || args.includes('-h')) {
    console.log('usage: npm run covers:cap -- [--dry-run] [--force]')
    return
  }

  const unknown = args.filter((arg) => arg !== '--dry-run' && arg !== '--force')
  if (unknown.length > 0) throw new Error(`unknown argument: ${unknown[0]}`)

  const dryRun = args.includes('--dry-run')
  const force = args.includes('--force')
  const config = loadConfig()
  const db = openDatabase(config.databasePath)
  const storage = createStorage(config.dataDir)

  try {
    const report = await capStoredCovers({ db, storage, dryRun, force })

    if (dryRun) {
      console.log(
        `would cap ${report.capped} of ${report.scanned} books' covers ` +
          `(${report.untouched} already small enough, unreadable or missing)`,
      )
      return
    }

    console.log(
      `capped ${report.capped} covers ` +
        `(${report.untouched} already small enough, unreadable or missing) ` +
        `— ${Math.round(report.bytes / 1024)} kB on disk now`,
    )

    /* a row an upload changed under the pass was left alone, not reverted */
    if (report.skipped > 0) {
      console.log(`${report.skipped} left alone: the jacket was replaced while the pass ran`)
    }
    for (const path of report.leftovers) {
      console.log(`${path} could not be removed; \`npm run gc\` will list it`)
    }
  } finally {
    db.close()
  }
}

main().catch((error: unknown) => {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
