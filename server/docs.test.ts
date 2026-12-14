import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * The PWA was retired (ADR-0064): the web client is online-only, and no source
 * comment may still present the deleted worker as a live cache.
 * `scripts/check-docs.mjs` rule 7i enforces the same sentence; this test reads
 * the real source tree so the claim cannot come back behind a green guard.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ROOTS = ['src', 'app', 'server', 'shared', 'electron', 'scripts', 'e2e', 'desktop']
const EXTENSIONS = /\.(ts|tsx)$/

/* Built in pieces so this file's own source cannot match the pattern it looks for. */
const STALE = new RegExp(
  [
    ['service', 'worker'].join(' '),
    'worker' + "'s (?:cover )?" + 'cache',
    'worker ' + 'claims',
    'no ' + 'worker registers',
  ].join('|'),
  'i',
)
const RETIRED = /\bretired\b|\bsuperseded\b|ADR-0064|ADR-0095/i

function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.tmp' || entry.name === 'build') continue
      yield* sourceFiles(path)
    } else if (EXTENSIONS.test(entry.name)) {
      yield path
    }
  }
}

test('no source comment presents the retired service worker as a live cache', () => {
  const offenders: string[] = []
  for (const dir of ROOTS) {
    for (const path of sourceFiles(dir)) {
      const lines = readFileSync(join(ROOT, path), 'utf8').split('\n')
      lines.forEach((line, index) => {
        if (STALE.test(line) && !RETIRED.test(line)) offenders.push(`${path}:${index + 1}  ${line.trim()}`)
      })
    }
  }
  assert.deepEqual(offenders, [], offenders.join('\n'))
})
