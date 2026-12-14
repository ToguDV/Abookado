/**
 * The desktop shell, end to end: a real server, the bundled Electron app, and
 * one window on a display `npm run desktop:smoke` chooses — `xvfb-run`'s
 * virtual one by default (scripts/desktop-smoke.mjs), the developer's own
 * only under `LIBRARY_SMOKE_HEADED=1`. A suite that puts windows on the
 * developer's screen gets closed mid-run, and rightly.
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
 * browser the suite is holding. A second launch in the same run points the
 * shell at a port nothing listens on: the refused main-frame load must put
 * the setup window back with the failure on it (ADR-0055), and because
 * `xwininfo` reads window titles rather than page text, that launch alone
 * opens a loopback debugging port so the suite can read the setup screen
 * itself.
 *
 * A runner with no display and no xvfb skips: a check that cannot start a window says
 * nothing about whether one would open, and failing there would be a lie about
 * the code.
 *
 *   npm run desktop:assets && npm run desktop:bundle
 *   npm run desktop:smoke
 *   DESKTOP_BIN=/usr/bin/library npm run desktop:smoke
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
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

function startApp(binary: string, target = origin, debuggingPort?: number): ChildProcess {
  /*
   * Chromium refuses to start its sandbox as root, and a container running this
   * suite usually is root: without the switch the process dies before it opens
   * a window, which reads as "the shell is broken". Only root gets it — the
   * sandbox stays on everywhere a sandbox can actually run.
   *
   * The debugging port is the dead-origin launch's alone: `xwininfo` can
   * prove the setup window came back, but only the DevTools protocol can
   * read the failure written on the page inside it. It binds loopback, it
   * lives for one throwaway launch against a port nothing listens on, and
   * the ordinary launch opens no such port at all.
   */
  const args = ['.']
  if (process.getuid?.() === 0) args.push('--no-sandbox')
  if (debuggingPort !== undefined) args.push(`--remote-debugging-port=${debuggingPort}`)

  const app = spawn(binary, args, {
    cwd: root,
    /* its own group for the same reason as the server: Chromium's helpers are
       children of a child, and stopping the window has to stop all of them */
    detached: true,
    env: {
      ...process.env,
      LIBRARY_URL: target,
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
 * A port the OS has just handed out and released: nothing listens on it,
 * which is the whole point — a connection to it is refused as surely as to
 * a dead server, without depending on a guessed number being free.
 *
 * `excluding` keeps the debugging port from being handed the very port the
 * dead origin must stay silent on: freed in sequence, the OS may offer the
 * same ephemeral number twice, and a DevTools endpoint listening where the
 * library window is about to knock would answer like a server.
 */
async function freePort(excluding?: number): Promise<number> {
  for (;;) {
    const port = await new Promise<number>((resolvePort, reject) => {
      const probe = createServer()
      probe.once('error', reject)
      probe.listen(0, '127.0.0.1', () => {
        const address = probe.address()
        probe.close(() => {
          if (address !== null && typeof address === 'object') resolvePort(address.port)
          else reject(new Error('the probe server has no port'))
        })
      })
    })
    if (port !== excluding) return port
  }
}

type SetupPage = { alert: string; host: string; port: string; portHint: string }

type CdpReply = { result?: { result?: { value?: unknown } } }

/**
 * What the setup screen currently shows — its danger alert's text and the two
 * address fields' values (ADR-0069) — read over the DevTools protocol, or
 * `null` while there is no page to read yet.
 *
 * One attempt, not a wait: the caller polls, and every failure here (the
 * port not open yet, the target still the dying library window, the socket
 * refused mid-handshake) means "not yet" rather than "broken". The two
 * expressions are the assertions this phase exists for: the alert is the
 * classified failure, address and all, and the fields are prefilled with the
 * address that failed — the retry the screen offers starts from it. Titles
 * from `xwininfo` cannot say either, which is why this launch opens the
 * port and the ordinary one does not.
 */
async function readSetupPage(port: number): Promise<SetupPage | null> {
  let socket: WebSocket | null = null
  try {
    const targets = (await (
      await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) })
    ).json()) as Array<{ type?: string; url?: string; webSocketDebuggerUrl?: string }>
    const target = targets.find(
      (candidate) => candidate.type === 'page' && candidate.url?.startsWith('app://'),
    )
    if (target?.webSocketDebuggerUrl === undefined) return null

    const ws = new WebSocket(target.webSocketDebuggerUrl)
    socket = ws
    await new Promise<void>((done, fail) => {
      const timer = setTimeout(() => fail(new Error(`timed out opening ${target.url}`)), 2000)
      ws.addEventListener(
        'open',
        () => {
          clearTimeout(timer)
          done()
        },
        { once: true },
      )
      ws.addEventListener(
        'error',
        () => {
          clearTimeout(timer)
          fail(new Error(`could not open a socket to ${target.url}`))
        },
        { once: true },
      )
    })

    let nextId = 0
    const pending = new Map<number, (reply: CdpReply) => void>()
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as { id?: number } & CdpReply
      if (message.id !== undefined) {
        pending.get(message.id)?.(message)
        pending.delete(message.id)
      }
    })
    const evaluate = async (expression: string): Promise<string> => {
      nextId += 1
      const id = nextId
      ws.send(
        JSON.stringify({
          id,
          method: 'Runtime.evaluate',
          params: { expression, returnByValue: true },
        }),
      )
      /* raced, not just awaited: a reply that never comes must read as
         "not yet" to the polling caller, not hang this attempt past the
         caller's own deadline */
      const reply = await Promise.race([
        new Promise<CdpReply>((done) => pending.set(id, done)),
        new Promise<never>((_done, fail) =>
          setTimeout(() => fail(new Error(`timed out evaluating in ${target.url}`)), 2000),
        ),
      ])
      const value = reply.result?.result?.value
      return typeof value === 'string' ? value : ''
    }

    const alert = await evaluate(
      "document.querySelector('[role=\"alert\"]')?.textContent ?? ''",
    )
    const host = await evaluate(
      "document.querySelector('input[name=\"server\"]')?.value ?? ''",
    )
    const written = await evaluate(
      "document.querySelector('input[name=\"port\"]')?.value ?? ''",
    )
    const portHint = await evaluate(
      "(() => { const input = document.querySelector('input[name=\"port\"]'); const id = input?.getAttribute('aria-describedby'); return id ? (document.getElementById(id)?.textContent ?? '') : '' })()",
    )
    return { alert, host, port: written, portHint }
  } catch {
    return null
  } finally {
    socket?.close()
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
      windowTitles().some((title) => title.includes('Abookado') && title.includes('127.0.0.1')),
    )
    note('the window title carries the origin')

    /*
     * The failure page (ADR-0055): the same bundled app, pointed at a port
     * nothing listens on, so the library window's first load is refused
     * (ERR_CONNECTION_REFUSED) before any worker could cache the origin.
     * What the owner must get instead of Chromium's error page is the
     * setup window, back, with the classified failure on it and the dead
     * address in its field. Window titles prove the surface changed — the
     * connect title present, the library title gone, because the library
     * window was closed rather than kept behind the setup one — and the
     * debugging port reads the page itself, since a title cannot say
     * whether the alert rendered. The server above is still listening on
     * its own port throughout: only the address is dead.
     */
    await stop(app)
    app = null

    const deadPort = await freePort()
    const deadOrigin = `http://127.0.0.1:${deadPort}`
    const debuggingPort = await freePort(deadPort)
    app = startApp(binary, deadOrigin, debuggingPort)

    let page: SetupPage | null = null
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (!alive(app)) throw new Error(`the app exited with ${app?.exitCode}:\n${appLog.join('')}`)
      page = await readSetupPage(debuggingPort)
      if (
        page !== null &&
        page.alert.includes('That address did not answer') &&
        page.alert.includes(deadOrigin)
      ) {
        /* the page is read as soon as it renders, which can beat the
           library window finishing its close: both titles are part of the
           condition, so the break means the surface has actually changed */
        const titlesNow = windowTitles()
        if (
          titlesNow.some((title) => title.startsWith('Abookado — Connect')) &&
          !titlesNow.some((title) => title.startsWith('Abookado — 127.0.0.1'))
        ) {
          break
        }
      }
      await wait(250)
    }
    if (
      page === null ||
      !page.alert.includes('That address did not answer') ||
      !page.alert.includes(deadOrigin)
    ) {
      throw new Error(
        `timed out waiting for the setup screen to show the failure for ${deadOrigin}: ` +
          `${page === null ? 'no setup page read' : `alert was ${JSON.stringify(page.alert)}`}\n${appLog.join('')}`,
      )
    }
    /* the port is its own field, so the address that failed is what the two
       fields compose back into (ADR-0069) */
    const shown = page.port === '' ? page.host : `${page.host}:${page.port}`
    if (shown !== deadOrigin) {
      throw new Error(
        `the setup fields hold ${JSON.stringify(shown)}, not the address that failed (${deadOrigin})`,
      )
    }
    /* on the desktop shell a bare host is completed to https, so an empty
       port lets the written scheme decide: https:// keeps 443 and http://
       keeps 80 (ADR-0070) */
    if (
      page.portHint.includes('http gets 8787') ||
      !page.portHint.includes('https:// keeps 443') ||
      !page.portHint.includes('http:// keeps 80')
    ) {
      throw new Error(
        `the setup port hint does not describe the desktop rule: ${JSON.stringify(page.portHint)}`,
      )
    }
    /* `startsWith`, not equality: `windowTitles` reads to a line's last quote, so its entries carry the class and instance behind the title — the title itself is the prefix */
    const titles = windowTitles()
    if (!titles.some((title) => title.startsWith('Abookado — Connect'))) {
      throw new Error(`no connect window is up: titles are ${titles.join(', ')}`)
    }
    if (titles.some((title) => title.startsWith('Abookado — 127.0.0.1'))) {
      throw new Error('the library window is still up behind the connect window')
    }
    note('a dead origin puts the connect window back, failure written on it')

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
