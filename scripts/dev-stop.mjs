#!/usr/bin/env node
/**
 * Stops whatever this project's dev loop left behind.
 *
 *   npm run dev:stop
 *   npm run dev:stop -- --dry-run   # say what it would stop, kill nothing
 *
 * `Ctrl+C` in the terminal that runs `npm run dev` — or `npm run desktop:dev` —
 * is the normal way out. This is for the other cases: a terminal closed with the
 * loop still inside it, a `tsx watch` that owns `:8787` after a crash, a second
 * `npm run dev` that lost the port and left a half-orphaned tree.
 *
 * The search and the signals live in `scripts/lib/dev-processes.mjs`, which the
 * desktop dev loop calls on its way out too, so "stop the loop" means the same
 * set of processes from both directions.
 */
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findDevProcesses, stopProcesses } from './lib/dev-processes.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const dryRun = process.argv.includes('--dry-run')
const unknown = process.argv.slice(2).filter((arg) => arg !== '--dry-run')
if (unknown.length > 0) {
  console.error(`✖ unknown argument: ${unknown[0]}`)
  console.error('  usage: npm run dev:stop -- [--dry-run]')
  process.exit(1)
}

const found = findDevProcesses({ root })

if (found.size === 0) {
  console.log('nothing of the dev loop is running')
  process.exit(0)
}

for (const [pid, reason] of found) {
  console.log(`${dryRun ? 'would stop' : 'stopping'} ${pid}: ${reason}`)
}
if (dryRun) process.exit(0)

const survivors = await stopProcesses([...found.keys()], {
  log: (message) => console.log(`  ${message}`),
})

if (survivors.length > 0) {
  console.error(`✖ still alive after SIGKILL: ${survivors.join(', ')}`)
  process.exit(1)
}

console.log(`stopped ${found.size} process${found.size === 1 ? '' : 'es'}`)
