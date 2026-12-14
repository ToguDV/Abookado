#!/usr/bin/env node
/*
 * `npm run desktop:dev` — one command, the whole loop.
 *
 * The shell needs four things to be useful in development: Vite for the client
 * (hot reload), the API on 8787 (Vite proxies `/api` to it), the shell process
 * bundled from `electron/` (esbuild, rebuilding on save), and the Electron
 * binary that runs it. Started by hand they are four terminals and a remembered
 * order; here they are one command that starts them in the right order, waits
 * for the API to answer, points the window at Vite, and takes the whole tree
 * down when the window closes.
 *
 * Two conveniences that are not shortcuts:
 *
 * - **An existing `npm run dev` is reused**, not killed, when it answers like
 *   this app (Vite on 5173 and `/api/health` saying `{ ok: true }`). A
 *   developer who already has one running should not get a second.
 * - **`LIBRARY_URL` wins.** With it set, no dev server is started at all: the
 *   point of that variable is to open a different server, and the shell's own
 *   screen is a local build (`dist-desktop/`), not something Vite serves.
 *
 * The sign-in form is not part of this loop either: `DEV_LOGIN` in `.env` is
 * read here only to say whether it is on. Vite is what injects it, and the
 * client signs in with it — see `vite.config.ts` and `app/lib/session.tsx`.
 *
 * **Stopping it stops all of it.** The window closing, `Ctrl+C`, a closed
 * terminal (`SIGHUP`) and a kill all run the same shutdown: the Vite + API pair,
 * the bundle watcher and the window go together, and the ports are checked
 * afterwards, because `tsx watch` runs the API as a child of its own and a
 * signal to its process group can leave that child holding `:8787`
 * (`scripts/lib/dev-processes.mjs` is the sweep that catches it).
 *
 * A save under `electron/` reaches the window only when the main process
 * restarts: esbuild rebuilds `dist-electron/` and Electron keeps running the
 * copy it loaded. The client, the API and the shell's own screen hot-reload as
 * usual.
 */
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { stopDevLoop } from './lib/dev-processes.mjs'

const root = resolve(import.meta.dirname, '..')

/* the same file the API reads, so one `.env` configures both */
try {
  process.loadEnvFile(resolve(root, '.env'))
} catch {
  /* no `.env` is a valid checkout: the defaults are the API's own */
}
const devCandidates = ['http://127.0.0.1:5173', 'http://localhost:5173']
const readyTimeoutMs = 90_000
const bundleTimeoutMs = 60_000

const bundleScript = resolve(root, 'scripts/electron-build.mjs')
/* what `package.json`'s `main` points at, and what the watcher overwrites */
const bundled = ['dist-electron/main.cjs', 'dist-electron/preload.cjs'].map((file) =>
  resolve(root, file),
)

let dev = null
let watcher = null
let window = null
let stopping = null
/* whether the Vite + API pair is *ours*: a pair found already running is the
   developer's other terminal's, and closing this window must not take it */
let startedDev = false

function run(command, args, options = {}) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit', ...options })
    child.on('error', fail)
    child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`${command} exited ${code}`))))
  })
}

/**
 * The Electron executable the package downloaded.
 *
 * `node_modules/electron` is a launcher plus `path.txt`, which names the
 * platform's binary inside its own `dist/` (see `e2e/desktop.ts`): joining the
 * two is what works on Linux, macOS and Windows alike.
 */
function electronBinary() {
  const name = resolve(root, 'node_modules/electron/path.txt')
  if (!existsSync(name)) return null
  const executable = readFileSync(name, 'utf8').trim()
  if (executable === '') return null
  return resolve(root, 'node_modules/electron/dist', executable)
}

/** Starts the Vite + API pair in its own process group, so it can be stopped whole. */
function startDev() {
  const child = spawn('npm', ['run', 'dev'], { cwd: root, stdio: 'inherit', detached: true })
  child.unref()
  dev = child
  startedDev = true
  return child
}

function stopDev() {
  if (!dev || dev.exitCode !== null) return
  try {
    /* the group, not the wrapper: `npm run dev` is concurrently, which is two
       more processes, and a signal to the parent leaves them holding the ports */
    process.kill(-dev.pid, 'SIGTERM')
  } catch {
    /* already gone */
  }
}

function stopWatcher() {
  if (!watcher || watcher.exitCode !== null) return
  /* SIGTERM, not SIGKILL: the bundler disposes esbuild's service process on the
     way out instead of leaving it holding the terminal */
  watcher.kill('SIGTERM')
}

/**
 * Everything down, once.
 *
 * Three layers, in the order that gets there fastest: the pair's own process
 * group, the two children this script holds directly, then the sweep — which is
 * what catches a server that `tsx watch` started outside that group, and a port
 * still held by something nobody remembers starting. Idempotent, because a
 * SIGINT arrives while the window is already closing as often as not.
 */
function shutdown(signal = 'SIGTERM') {
  stopping ??= (async () => {
    stopDev()
    stopWatcher()
    if (window && window.exitCode === null) window.kill(signal)

    /* A reused dev server is not ours to stop: only the pair this script
       started is swept for the child `tsx watch` left behind. */
    if (!startedDev) return

    const found = await stopDevLoop({ root, log: (message) => console.log(`desktop: ${message}`) })
    if (found.size > 0) {
      console.log(`desktop: stopped ${found.size} leftover process${found.size === 1 ? '' : 'es'}`)
    }
  })()

  return stopping
}

async function answers(url) {
  try {
    const response = await fetch(new URL('/api/health', url), { signal: AbortSignal.timeout(1500) })
    if (!response.ok) return false
    const body = await response.json()
    return body?.ok === true
  } catch {
    return false
  }
}

async function findRunning() {
  for (const candidate of devCandidates) {
    if (await answers(candidate)) return candidate
  }
  return null
}

async function waitForDev() {
  const deadline = Date.now() + readyTimeoutMs
  while (Date.now() < deadline) {
    const found = await findRunning()
    if (found) return found
    if (dev?.exitCode) throw new Error(`npm run dev exited ${dev.exitCode} before answering`)
    await sleep(300)
  }
  throw new Error(`nothing answered /api/health on 5173 within ${readyTimeoutMs / 1000}s`)
}

/**
 * Starts the esbuild watcher and waits for its first build.
 *
 * The wait is the point: `electron .` reads `package.json`'s `main` at launch,
 * and on a fresh checkout that file does not exist yet. A failed build keeps the
 * watcher alive (the next save is the fix), so a timeout here is the honest
 * report — the esbuild error is already on screen above it.
 */
async function startBundle() {
  watcher = spawn(process.execPath, [bundleScript, '--watch'], { cwd: root, stdio: 'inherit' })
  const deadline = Date.now() + bundleTimeoutMs
  while (Date.now() < deadline) {
    if (bundled.every((file) => existsSync(file))) return
    if (watcher.exitCode !== null) throw new Error(`the shell bundler exited ${watcher.exitCode}`)
    await sleep(200)
  }
  throw new Error(`no bundle in dist-electron/ within ${bundleTimeoutMs / 1000}s`)
}

async function main() {
  /* the setup screen is a build of its own, loaded from disk, never from Vite */
  console.log('desktop: building the shell screen')
  await run('npm', ['run', 'desktop:assets'])

  if (process.env.DEV_LOGIN?.trim()) {
    console.log('desktop: DEV_LOGIN is set, so the app signs itself in')
  }

  let address = process.env.LIBRARY_URL?.trim() || null
  if (address) {
    console.log(`desktop: using LIBRARY_URL=${address} (no dev server started)`)
  } else {
    address = await findRunning()
    if (address) {
      console.log(`desktop: reusing the dev server already running at ${address}`)
    } else {
      console.log('desktop: starting vite + api')
      startDev()
      address = await waitForDev()
      console.log(`desktop: dev server ready at ${address}`)
    }
  }

  await startBundle()

  let binary = electronBinary()
  if (binary === null || !existsSync(binary)) {
    /* The `electron` package is a launcher, not a binary: version 45 has no
       postinstall, and its own `install.js` is what fetches the ~100 MB runtime.
       It is idempotent and instant once the download has happened once. */
    console.log('desktop: fetching the Electron binary (first run only)')
    await run(process.execPath, [resolve(root, 'node_modules/electron/install.js')])
    binary = electronBinary()
    if (binary === null || !existsSync(binary)) {
      throw new Error(
        `the Electron download did not produce the binary named by ${resolve(root, 'node_modules/electron/path.txt')}`,
      )
    }
  }

  /* `electron .` resolves the entry through `package.json`'s `main`, which is
     exactly what a packaged run does: the dev loop differs in the address, not
     in how the window is built */
  const child = spawn(binary, ['.'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, LIBRARY_URL: address },
  })
  window = child

  child.on('exit', async (code) => {
    /* the window is the loop: closing it takes the dev server with it */
    await shutdown()
    process.exit(code ?? 0)
  })
}

/* Installed before the first slow step, so a `Ctrl+C` during the build is not a
   loop left running with nothing on screen to say so. A closed terminal is
   `SIGHUP`, which is the path that used to leave the API holding its port. */
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) {
  process.on(signal, async () => {
    await shutdown(signal)
    process.exit(signal === 'SIGINT' ? 130 : 143)
  })
}

main().catch(async (error) => {
  console.error(`desktop: ${error instanceof Error ? error.message : String(error)}`)
  await shutdown()
  process.exit(1)
})
