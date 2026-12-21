/**
 * The dev loop's processes, found and stopped — one implementation for the two
 * commands that need it.
 *
 * `npm run dev:stop` is the manual exit; `scripts/desktop-dev.mjs` needs the
 * same thing on the way out, because Ctrl+C in that loop does not reach the
 * server: `npm run dev` is spawned detached (its own process group, so the
 * group signal is possible at all) and `tsx watch` runs the API as a *child of
 * its own*, which a signal to the group can leave behind holding `:8787`.
 *
 * So the search is two-fold on purpose: the dev loop's shapes, confirmed by the
 * process's working directory, **and** whatever listens on a dev port, whatever
 * its command line says. The second is what catches a survivor.
 *
 * Nothing here trusts a command line for identity — `/proc/<pid>/cwd` decides
 * whether a process belongs to this checkout — and the caller's own lineage is
 * never a candidate, so the command cannot kill the terminal that asked.
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, readlinkSync } from 'node:fs'

export const DEV_PORTS = [5173, 8787]

/** How long a process is given to leave on SIGTERM before SIGKILL. */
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

/** Never a candidate: the exit commands themselves and npm's own wrapper. */
const NEVER = [/dev-stop\.mjs/, /node_modules\/\.bin\/npm/, /npm-cli\.js/]

/**
 * Every process of this project's dev loop, as `pid → why it is one`.
 *
 * `root` is the checkout; a shape match in another project is not ours to stop.
 */
export function findDevProcesses({ root, ports = DEV_PORTS }) {
  const protected_ = lineage()
  const found = new Map()

  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    const pid = Number(entry)
    if (protected_.has(pid)) continue

    const command = readCommand(pid)
    if (!command) continue
    if (NEVER.some((shape) => shape.test(command))) continue

    const shape = SHAPES.find((candidate) => candidate.test(command))
    if (shape && runsIn(pid, root)) found.set(pid, describe(command))
  }

  /* a port that is taken in this checkout is a process this exists to stop,
     whether or not its command line looks like ours — a `npm start` in
     production mode, say */
  for (const pid of listenersOn(ports)) {
    if (protected_.has(pid) || found.has(pid) || !runsIn(pid, root)) continue
    found.set(pid, `${describe(readCommand(pid))} (listening)`)
  }

  return found
}

/** SIGTERM, a grace period, then SIGKILL — resolves with the pids still alive. */
export async function stopProcesses(pids, { graceMs = GRACE_MS, log = () => {} } = {}) {
  for (const pid of pids) signal(pid, 'SIGTERM')

  const survivors = await waitFor(pids, graceMs)
  for (const pid of survivors) {
    log(`${pid} ignored SIGTERM, killing it`)
    signal(pid, 'SIGKILL')
  }

  return waitFor(survivors, 1000)
}

/**
 * The loop, stopped: whichever of its processes are running, gone.
 *
 * Resolves with the reason map so a caller can say what it stopped — and with an
 * empty map being a perfectly good answer, since a command that exits 0 when
 * there was nothing to do is one a script can run blindly.
 */
export async function stopDevLoop({ root, ports = DEV_PORTS, graceMs = GRACE_MS, log } = {}) {
  const found = findDevProcesses({ root, ports })
  await stopProcesses([...found.keys()], { graceMs, log })
  return found
}

/* --------------------------------------------------------------- internals -- */

function readCommand(pid) {
  try {
    return readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim()
  } catch {
    return ''
  }
}

/** Whether the process's working directory is the checkout or under it. */
function runsIn(pid, root) {
  try {
    const cwd = readlinkSync(`/proc/${pid}/cwd`)
    return cwd === root || cwd.startsWith(`${root}/`)
  } catch {
    return false
  }
}

/** This process and its ancestors: the shell, npm, the terminal multiplexer. */
function lineage() {
  const chain = new Set([process.pid])
  let pid = process.ppid

  while (pid > 1 && !chain.has(pid)) {
    chain.add(pid)
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
      /* after the command's own parentheses: state, ppid, … */
      pid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
      if (!Number.isFinite(pid)) break
    } catch {
      break
    }
  }

  return chain
}

/** `bash -c node …` is a wall of text: keep the part that names the process. */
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
