/**
 * The desktop shell, end to end: a real server, the bundled Electron app, and
 * one window on a real display.
 *
 * This is not the browser suite and does not try to be one. Playwright drives a
 * page it started; here the thing under test is the process that starts the
 * page, so there is nothing to drive — the window belongs to Electron, loads
 * the owner's origin as remote content, and has no preload the suite could
 * reach through. What it proves is the part `test:smoke` cannot see: the app
 * boots from `dist-electron/`, reads `LIBRARY_URL`, keeps running, opens a
 * window titled after the origin, and that window really fetched the client
 * from the server. `/api/auth/me` is the signal: only the app's JavaScript asks
 * for it, so seeing it in the server's own log means the shell ran and the page
 * inside it signed in — a separate process on one display, not a page in a
 * browser the suite is holding.
 *
 * A runner with no display skips: a check that cannot start a window says
 * nothing about whether one would open, and failing there would be a lie about
 * the code.
 *
 *   npm run desktop:assets && npm run desktop:bundle
 *   npm run desktop:smoke
 *   DESKTOP_BIN=/usr/bin/library npm run desktop:smoke
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { upsertOwner } from '../server/auth/service.ts'
import { openDatabase } from '../server/db.ts'

const root = resolve(import.meta.dirname, '..')
const work = join(root, '.tmp/desktop')

const owner = 'desktop-smoke'
const password = 'desktop-smoke-password'
const port = Number(process.env.DESKTOP_SMOKE_PORT ?? 8791)
const origin = `http://127.0.0.1:${port}`
const timeoutMs = 60_000

/* What `package.json`'s `main` points at. Electron resolves it from the
   package root, which is what `electron .` means, so this is the file the
   window actually runs and the only one worth failing over. The preload is
   bundled beside it and is a build artefact of the same command. */
const bundle = join(root, 'dist-electron/main.cjs')

const serverLog: string[] = []
const appLog: string[] = []

function note(message: string): void {
  console.log(`desktop: ${message}`)
}

function wait(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms))
}

async function until(what: string, check: () => boolean): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) return
    await wait(200)
  }
  throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}`)
}

function seed(): void {
  rmSync(work, { recursive: true, force: true })
  for (const dir of ['xdg/config', 'xdg/data', 'xdg/cache']) {
    mkdirSync(join(work, dir), { recursive: true })
  }

  const db = openDatabase(join(work, 'library.db'))
  upsertOwner(db, owner, password)
  db.close()
}

/**
 * The Electron binary the `electron` package downloaded.
 *
 * `node_modules/electron` ships a launcher script plus `path.txt`, which names
 * the executable inside its own `dist/` — the platform's file name, and the one
 * thing that differs between checkouts. Joining the two is the documented way
 * for a script to find it; `require('electron')` from here would just hand back
 * the same string through a CommonJS require this ESM file cannot make.
 */
function electronBinary(): string {
  const override = process.env.DESKTOP_BIN
  if (override) return resolve(root, override)

  const name = join(root, 'node_modules/electron/path.txt')
  if (!existsSync(name)) {
    /* the package is a launcher: its binary is fetched by its own installer,
       which `npm ci` does not guarantee it ran (see the message below) */
    throw new Error(
      `no Electron binary: ${name} is missing. Run \`node node_modules/electron/install.js\`.`,
    )
  }
  return join(root, 'node_modules/electron/dist', readFileSync(name, 'utf8').trim())
}

function startServer(): ChildProcess {
  const server = spawn('npm', ['run', 'start'], {
    cwd: root,
    /*
     * Its own process group, because this command is a chain and only the top
     * of it is the child this file holds: `npm run start` starts `tsx`, which
     * starts the server. npm does not forward a signal to what it started, so a
     * SIGTERM to this pid removes npm and leaves the listener running — holding
     * the port for the next run and, worse, holding the pipes this suite reads,
     * which keeps this process alive after `ok` so the command never returns.
     * A group is what `stop` can signal as a whole.
     */
    detached: true,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      DATA_DIR: work,
      DATABASE_PATH: join(work, 'library.db'),
      WEB_ROOT: join(root, 'dist'),
      COOKIE_SECURE: 'false',
      TRUST_PROXY: 'false',
      LOG_LEVEL: 'info',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  const collect = (chunk: Buffer) => serverLog.push(chunk.toString('utf8'))
  server.stdout?.on('data', collect)
  server.stderr?.on('data', collect)
  return server
}

function startApp(binary: string): ChildProcess {
  /*
   * Chromium refuses to start its sandbox as root, and a container running this
   * suite usually is root: without the switch the process dies before it opens
   * a window, which reads as "the shell is broken". Only root gets it — the
   * sandbox stays on everywhere a sandbox can actually run.
   */
  const args = ['.']
  if (process.getuid?.() === 0) args.push('--no-sandbox')

  const app = spawn(binary, args, {
    cwd: root,
    /* its own group for the same reason as the server: Chromium's helpers are
       children of a child, and stopping the window has to stop all of them */
    detached: true,
    env: {
      ...process.env,
      LIBRARY_URL: origin,
      /* its own profile: the run must not touch the owner's saved address,
         window bounds, session, worker cache or Chromium data */
      XDG_CONFIG_HOME: join(work, 'xdg/config'),
      XDG_DATA_HOME: join(work, 'xdg/data'),
      XDG_CACHE_HOME: join(work, 'xdg/cache'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  const collect = (chunk: Buffer) => appLog.push(chunk.toString('utf8'))
  app.stdout?.on('data', collect)
  app.stderr?.on('data', collect)
  return app
}

/** Whether the X tools are here at all, so a missing package reads as a skip. */
function hasXwininfo(): boolean {
  try {
    execFileSync('xwininfo', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function alive(child: ChildProcess | null | undefined): boolean {
  return Boolean(child && child.exitCode === null && child.signalCode === null)
}

/** Titles of the windows the X server knows, or an empty list. */
function windowTitles(): string[] {
  try {
    const tree = execFileSync('xwininfo', ['-root', '-tree'], { encoding: 'utf8' })
    return tree
      .split('\n')
      .map((line) => {
        const start = line.indexOf('"')
        const end = line.lastIndexOf('"')
        return start >= 0 && end > start ? line.slice(start + 1, end) : ''
      })
  } catch {
    return []
  }
}

/**
 * Ends a child *and its group*.
 *
 * Both processes this file starts are spawned `detached` (see above), so this
 * pid is also a group id and a negative pid is every process that chain
 * started. That is the only signal that reaches the server behind `npm` and the
 * renderers behind Electron; signalling the pid alone is what left a listener
 * on the smoke's port and the suite unable to exit.
 *
 * The wait is on the group, not on the child: npm exits on its own signal while
 * the server it started takes another moment, and returning when the top is
 * gone is how the pipes stayed open.
 */
function signal(child: ChildProcess, sent: NodeJS.Signals | number): boolean {
  try {
    process.kill(-(child.pid as number), sent)
    return true
  } catch {
    /* the group is already gone, or the pid was never a group leader */
    return false
  }
}

function groupAlive(child: ChildProcess): boolean {
  return signal(child, 0)
}

async function stop(child: ChildProcess | null): Promise<void> {
  if (child?.pid === undefined) return

  signal(child, 'SIGTERM')
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (!groupAlive(child)) return
    await wait(100)
  }

  /* a process that outlived its grace period is a window or a port the next
     run cannot have; the group is asked once more, and a group that is already
     gone answers `ESRCH` above rather than a signal to a recycled pid */
  signal(child, 'SIGKILL')
  await wait(100)
}

async function main(): Promise<void> {
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    note('skipped: no display, so no window could open')
    return
  }
  if (!hasXwininfo()) {
    note('skipped: xwininfo is missing (install x11-utils to read the window titles)')
    return
  }
  if (!existsSync(join(root, 'dist/index.html'))) {
    throw new Error('no dist/ to serve. Run `npm run build` first.')
  }
  if (!existsSync(bundle)) {
    throw new Error(
      `no shell bundle at ${bundle}. Build it first: npm run desktop:assets && npm run desktop:bundle`,
    )
  }

  /* resolved after the preconditions, so a checkout without `npm install` fails
     on the bundle it also lacks rather than on the binary it cannot name */
  const binary = electronBinary()
  if (!existsSync(binary)) {
    throw new Error(
      `no Electron binary at ${binary}. The package is installed but its runtime is not: run \`node node_modules/electron/install.js\` once.`,
    )
  }

  seed()
  note(`library seeded in ${work} for ${owner}@${origin}`)

  let server: ChildProcess | null = null
  let app: ChildProcess | null = null

  /*
   * Ctrl-C is the way out of a wait that will not end, and both children now
   * lead their own process group (see `startServer`), so the terminal's signal
   * no longer reaches them: without this, interrupting the suite leaves a
   * server holding the port and a window on the display, and the next run
   * fails on the address. The handler stops the same two groups `stop` does and
   * then leaves; `finally` below still covers the ordinary path.
   */
  const interrupt = (code: number) => () => {
    void Promise.all([stop(app), stop(server)]).finally(() => process.exit(code))
  }
  process.once('SIGINT', interrupt(130))
  process.once('SIGTERM', interrupt(143))

  try {
    server = startServer()
    await until('the API to listen', () => serverLog.join('').includes('Server listening'))

    app = startApp(binary)
    await until('the window to fetch the client', () => {
      if (!alive(app)) throw new Error(`the app exited with ${app?.exitCode}:\n${appLog.join('')}`)
      const log = serverLog.join('')
      return log.includes('"url":"/"') && log.includes('"/api/auth/me"')
    })
    note('the window loaded the client and asked it who it is')

    await until('a window titled after the origin', () =>
      windowTitles().some((title) => title.includes('Library') && title.includes('127.0.0.1')),
    )
    note('the window title carries the origin')

    note('ok')
  } finally {
    await stop(app)
    await stop(server)
  }
}

main().catch((error: unknown) => {
  console.error(`desktop: FAILED — ${error instanceof Error ? error.message : String(error)}`)
  if (serverLog.length) console.error(`\nserver log:\n${serverLog.join('')}`)
  if (appLog.length) console.error(`\napp log:\n${appLog.join('')}`)
  process.exitCode = 1
})
