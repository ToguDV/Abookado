#!/usr/bin/env node
/**
 * Stops whatever this project's dev loop left behind.
 *
 *   npm run dev:stop
 *   npm run dev:stop -- --dry-run   # say what it would stop, kill nothing
 *
 * `Ctrl+C` in the terminal that runs `npm run dev` is the normal way out —
 * `concurrently -k` takes the sibling down with the one that dies. This is for
 * the other cases: a terminal closed with the loop still inside it, a `tsx
 * watch` that owns `:8787` after a crash, a second `npm run dev` that lost the
 * port and left a half-orphaned tree.
 *
 * It is deliberately blunt about *what* it stops and careful about *whose*: a
 * process is a candidate only if it is a dev-loop shape (Vite, the API's watch,
 * concurrently, the desktop dev script) **and** runs inside this project, read
 * from `/proc/<pid>/cwd` rather than trusted from a command line. Anything
 * listening on 5173 or 8787 is caught too, whatever its shape, because a port
 * that is taken is the reason someone runs this.
 *
 * SIGTERM first, so Vite removes its temp files and Fastify closes the database,
 * then SIGKILL for whatever ignored it. Exiting 0 when nothing was running is
 * the point: this is a command a script may run at the start of a job.
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORTS = [5173, 8787]
const GRACE_MS = 3000

/** The shapes the dev loop takes, matched against the command line. */
const SHAPES = [
  /node_modules\/\.bin\/vite/,
  /node_modules\/vite\/bin\/vite\.js/,
  /tsx\s+watch\s+server\/index\.ts/,
  /node_modules\/\.bin\/concurrently/,
  /node_modules\/concurrently\//,
  /scripts\/desktop-dev\.mjs/,
]

/** Never the shell that asked, nor this script, nor our npm wrappers. */
const NEVER = [/dev-stop\.mjs/, /node_modules\/\.bin\/npm/, /npm-cli\.js/]

const dryRun = process.argv.includes('--dry-run')
const unknown = process.argv.slice(2).filter((arg) => arg !== '--dry-run')
if (unknown.length > 0) {
  console.error(`✖ unknown argument: ${unknown[0]}`)
  console.error('  usage: npm run dev:stop -- [--dry-run]')
  process.exit(1)
}

const self = process.pid
const found = new Map() // pid -> reason

for (const entry of readdirSync('/proc')) {
  if (!/^\d+$/.test(entry)) continue
  const pid = Number(entry)
  if (pid === self) continue

  const command = readCommand(pid)
  if (!command) continue
  if (NEVER.some((shape) => shape.test(command))) continue

  const shape = SHAPES.find((candidate) => candidate.test(command))
  if (shape && runsHere(pid)) found.set(pid, describe(command))
}

/* A port that is taken is a process this command exists to stop, whether or not
   its command line looks like ours — a `npm start` in production mode, say. */
for (const pid of listenersOn(PORTS)) {
  if (pid === self || found.has(pid)) continue
  found.set(pid, `${describe(readCommand(pid))} (listening)`)
}

if (found.size === 0) {
  console.log('nothing of the dev loop is running')
  process.exit(0)
}

for (const [pid, reason] of found) {
  console.log(`${dryRun ? 'would stop' : 'stopping'} ${pid}: ${reason}`)
}
if (dryRun) process.exit(0)

for (const pid of found.keys()) signal(pid, 'SIGTERM')

const survivors = await waitFor([...found.keys()], GRACE_MS)
for (const pid of survivors) {
  console.log(`  ${pid} ignored SIGTERM, killing it`)
  signal(pid, 'SIGKILL')
}
await waitFor(survivors, 1000)

console.log(`stopped ${found.size} process${found.size === 1 ? '' : 'es'}`)

/* ------------------------------------------------------------- helpers ---- */

function readCommand(pid) {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim()
  } catch {
    return ''
  }
}

/** Whether the process's working directory is this project or under it. */
function runsHere(pid) {
  try {
    const cwd = readlinkSync(`/proc/${pid}/cwd`)
    return cwd === PROJECT_ROOT || cwd.startsWith(`${PROJECT_ROOT}/`)
  } catch {
    return false
  }
}

/** `bash -c node ...` is a wall of text: keep the part that names the process. */
function describe(command) {
  const short = command.replace(/^\/\S+\/node\s+/, '').slice(0, 110)
  return short || 'unknown process'
}

function signal(pid, name) {
  try {
    process.kill(pid, name)
  } catch {
    /* already gone, which is the goal */
  }
}

/** Resolves with the pids that are still alive after `ms`. */
async function waitFor(pids, ms) {
  const deadline = Date.now() + ms
  let alive = pids.filter(isAlive)

  while (alive.length > 0 && Date.now() < deadline) {
    await new Promise((done) => setTimeout(done, 100))
    alive = alive.filter(isAlive)
  }
  return alive
}

function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** The pids `ss` reports listening on one of `ports` (empty without `ss`). */
function listenersOn(ports) {
  const pids = new Set()
  let output = ''

  try {
    output = execFileSync('ss', ['-ltnpH'], { encoding: 'utf8' })
  } catch {
    return pids
  }

  for (const line of output.split('\n')) {
    const local = line.trim().split(/\s+/)[3] ?? ''
    const port = Number(local.slice(local.lastIndexOf(':') + 1))
    if (!ports.includes(port)) continue

    for (const match of line.matchAll(/pid=(\d+)/g)) pids.add(Number(match[1]))
  }

  return pids
}
