/**
 * The shelf's jackets, painted by the shell and measured in pixels (ADR-0052).
 *
 * Capping a stored cover is only worth anything if the thing that paints it
 * agrees, and the shell is the target that failed first: its Chromium reports
 * `gpu_compositing: disabled_software` on the machines this was measured on, and
 * a software compositor point-samples an extreme downscale — a 2100 px jacket
 * becomes speckle where an ideal resampler stays smooth, and the title turns
 * into hard blocks. The browser suite measures the same matrix in a page it
 * owns (`e2e/covers.spec.ts`); this one measures the window the shell really
 * produced, which is the compositor that has to be right for the desktop app.
 *
 * So the real bundle loads the real client from a real server, and the pixels
 * that window produced are compared with what Lanczos would have painted from
 * the same bytes.
 *
 * The capture is Playwright's element screenshot: checked against an X11 grab of
 * the same window on the same display, it carries the artefact identically
 * (MAE 19.1 both ways with the raw jacket), so there is no second capture path
 * to keep working.
 *
 * A runner with no display and no xvfb skips, for the reason `desktop.ts` gives: a check
 * that cannot start a window says nothing about whether one would open.
 *
 *   npm run desktop:bundle && npx vite build
 *   npm run desktop:covers
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { _electron, request, type APIRequestContext, type ElectronApplication, type Locator, type Page } from 'playwright'
import { upsertOwner } from '../server/auth/service.ts'
import { openDatabase } from '../server/db.ts'
import {
  COVER_CASES,
  envelopeViolation,
  measureCover,
  pixelsOf,
  seedCovers,
  servedCover,
  storedCover,
  titleOf,
  violations,
  type CoverCase,
  type Quality,
  type Seeded,
} from './cover-fixtures.ts'

const root = resolve(import.meta.dirname, '..')
const work = join(root, '.tmp/desktop-covers')

const owner = 'desktop-covers'
const password = 'desktop-covers-password'
/* 8791 belongs to `desktop:smoke`; the two can run side by side */
const port = Number(process.env.DESKTOP_COVERS_PORT ?? 8792)
const origin = `http://127.0.0.1:${port}`

/* What `package.json`'s `main` points at, and the client the server serves:
   the window shows nothing without either. */
const bundle = join(root, 'dist-electron/main.cjs')
const client = join(root, 'dist/index.html')

/**
 * The shapes a rescale can hurt most, re-measured after the window becomes a
 * phone: the two largest jackets, the two extreme aspect ratios, the jacket
 * with no detail to lose and the owner-uploaded page-one cover.
 */
const EXTREMES = [
  'huge-portrait',
  'huge-4k',
  'banner',
  'strip',
  'tiny-single',
  'pdf-owner-huge',
] as const

const PHONE = { width: 420, height: 900 }
const LAUNCH_TIMEOUT = 60_000
const IMAGE_TIMEOUT = 30_000

const serverLog: string[] = []

function note(message: string): void {
  console.log(`desktop-covers: ${message}`)
}

function wait(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms))
}

/** One jacket as it was painted, at one window size. */
type Measurement = {
  item: CoverCase
  size: string
  /** `null` for a generated jacket: there is no image to compare. */
  quality: Quality | null
  verdict: string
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
 * The server, as its own process.
 *
 * Node runs `server/index.ts` through tsx's loader rather than through the
 * `tsx` CLI, so this pid *is* the listener: nothing sits between the signal and
 * the process that holds the port, which is the failure `desktop.ts` spends a
 * process group on. `LOG_LEVEL=warn` keeps the import chatter out of the log
 * this file prints when something goes wrong.
 */
function startServer(): ChildProcess {
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    cwd: root,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      DATABASE_PATH: join(work, 'library.db'),
      DATA_DIR: work,
      COOKIE_SECURE: 'false',
      LOG_LEVEL: 'warn',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  const collect = (chunk: Buffer) => serverLog.push(chunk.toString('utf8'))
  server.stdout?.on('data', collect)
  server.stderr?.on('data', collect)
  return server
}

async function waitForHealth(server: ChildProcess): Promise<void> {
  const deadline = Date.now() + LAUNCH_TIMEOUT
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error(`the server exited with ${server.exitCode}:\n${serverLog.join('')}`)
    }
    try {
      const response = await fetch(`${origin}/api/health`)
      if (response.ok) return
    } catch {
      /* not listening yet */
    }
    await wait(200)
  }
  throw new Error(`timed out after ${LAUNCH_TIMEOUT} ms waiting for ${origin}/api/health`)
}

async function apiSignIn(api: APIRequestContext): Promise<void> {
  const response = await api.post('/api/auth/login', { data: { username: owner, password } })
  if (!response.ok()) {
    throw new Error(`the API refused the credential: ${response.status()} ${await response.text()}`)
  }
}

async function stop(child: ChildProcess | null): Promise<void> {
  if (!child?.pid || child.exitCode !== null) return

  const exited = new Promise<void>((done) => child.once('exit', () => done()))
  child.kill('SIGTERM')
  await Promise.race([exited, wait(5000)])

  if (child.exitCode === null) child.kill('SIGKILL')
}

/**
 * The shelf signs in through its own door, not with a cookie smuggled into the
 * profile: the window's session is part of what this check opens.
 */
async function signInOnPage(win: Page): Promise<void> {
  await win.getByLabel('Username', { exact: true }).fill(owner)
  await win.getByLabel('Password', { exact: true }).fill(password)
  await win.getByRole('button', { name: 'Sign in' }).click()
  await win.getByRole('heading', { name: 'Shelf', exact: true }).waitFor({ timeout: IMAGE_TIMEOUT })
}

function coverButton(win: Page, item: CoverCase) {
  return win.locator(`button[aria-label="Open ${titleOf(item)}"]`)
}

/**
 * Waits until the browser has the decoded pixels, not merely the element: the
 * jacket is `loading="lazy"`, so it does not exist as an image until the shelf
 * has scrolled it near the viewport.
 *
 * `decode()` and not `naturalWidth`: under a `srcSet` the DOM reports the
 * intrinsic size density-corrected, so the 1×1 jacket painted into a 117 px box
 * answers `0` — the number a jacket that never arrived also answers (ADR-0053).
 */
async function waitForDecoded(win: Page, item: CoverCase): Promise<void> {
  const label = `Open ${titleOf(item)}`
  await win.waitForFunction(
    async (text) => {
      const button = [...document.querySelectorAll('button')].find(
        (node) => node.getAttribute('aria-label') === text,
      )
      const image = button?.querySelector('img')
      if (!image) return false
      try {
        await (image as HTMLImageElement).decode()
        return true
      } catch {
        return false
      }
    },
    label,
    { timeout: IMAGE_TIMEOUT },
  )
}

/**
 * An element screenshot of a frame the window has actually painted.
 *
 * With the compositor in software the first capture after the window changes
 * size can come back as the previous frame, and a stale frame here is a lie in
 * either direction: measured in this repo's Electron, the first two captures of
 * the first jacket after `setViewportSize` still showed the generated art at
 * MAE 82 while a capture 100 ms later showed the image at 1.8. Two captures
 * that agree, with a breath between them, are a frame that stopped changing —
 * and a paint that is genuinely wrong agrees with itself and is still measured,
 * so this waits for the window and never for a verdict.
 */
async function settledScreenshot(page: Page, target: Locator): Promise<Buffer> {
  let shot = await target.screenshot()

  for (let attempt = 0; attempt < 4; attempt += 1) {
    await page.evaluate(
      () =>
        new Promise<void>((done) => {
          requestAnimationFrame(() => requestAnimationFrame(() => done()))
        }),
    )
    await wait(120)
    const next = await target.screenshot()
    if (next.equals(shot)) return next
    shot = next
  }

  return shot
}

/**
 * Measures every card that carries a jacket, at whatever size the window is.
 *
 * The reference is the bytes the server actually sent, fetched over the API, so
 * a case fails for how it was painted and never for what the file contained.
 */
async function measureShelf(options: {
  win: Page
  api: APIRequestContext
  items: readonly CoverCase[]
  size: string
  seeded: Map<string, Seeded>
  jackets: Map<number, Buffer>
  problems: string[]
  measured: Measurement[]
}): Promise<void> {
  const { win, api, items, size, seeded, jackets, problems, measured } = options

  for (const item of items) {
    const where = `${item.key} (${item.format}, ${size})`
    const record = (quality: Quality | null, verdict: string) =>
      measured.push({ item, size, quality, verdict })

    const cover = coverButton(win, item)
    if ((await cover.count()) === 0) {
      problems.push(`${where}: the shelf has no cover for it`)
      record(null, 'missing')
      continue
    }

    try {
      await cover.scrollIntoViewIfNeeded()
      await waitForDecoded(win, item)

      const image = cover.locator('img')

      const problemsBefore = problems.length

      /* ADR-0052's promise, on the file: what is on disk is inside the cap.
         `naturalWidth` cannot check it any more — a `srcSet` makes the DOM
         report the CSS box, not the bytes (ADR-0053). */
      const stored = seeded.get(titleOf(item))
      if (!stored) throw new Error('it was never seeded')
      const bytes = jackets.get(stored.id) ?? (await storedCover(api, stored.id))
      jackets.set(stored.id, bytes)

      const persisted = await pixelsOf(bytes)
      const capped = envelopeViolation(persisted.width, persisted.height)
      if (capped) problems.push(`${where}: ${capped}`)

      /* and the pixels against the rendition the window actually painted, which
         is the rung of the ladder the shell's device pixel ratio picked */
      const served = await servedCover(api, image)
      const quality = await measureCover({
        shown: await settledScreenshot(win, image),
        stored: served.bytes,
      })

      const found = violations(quality, where)
      problems.push(...found)
      record(quality, found.length === 0 && problems.length === problemsBefore ? 'ok' : 'FAIL')
    } catch (error) {
      /* one card that cannot be read must not hide the other twenty-one */
      problems.push(`${where}: ${error instanceof Error ? error.message : String(error)}`)
      record(null, 'FAIL')
    }
  }
}

/**
 * A book with no jacket of its own gets the generated one: no `<img>` at all,
 * and a box that was laid out. A missing image that collapses the cover is the
 * same failure as a jacket that painted badly.
 */
async function checkGenerated(
  win: Page,
  problems: string[],
  measured: Measurement[],
): Promise<void> {
  for (const item of COVER_CASES.filter((entry) => entry.via === 'none')) {
    const where = `${item.key} (${item.format})`
    const cover = coverButton(win, item)
    await cover.scrollIntoViewIfNeeded()

    const images = await cover.locator('img').count()
    const box = await cover.boundingBox()
    const sized = box !== null && box.width >= 20 && box.height >= 20

    if (images > 0) problems.push(`${where}: the shelf drew an <img> for a book with no jacket`)
    if (!sized) problems.push(`${where}: the generated jacket has no size`)

    measured.push({
      item,
      size: 'desktop',
      quality: null,
      verdict: images === 0 && sized ? 'generated' : 'FAIL',
    })
  }
}

function printTable(measured: readonly Measurement[]): void {
  const head = ['case', 'format', 'size', 'mae', 'blocked %', 'verdict']
  /* an enlarged jacket is out of scope for the pixel limits (see `violations`):
     printing its numbers next to a verdict of `ok` reads like a lie */
  const scored = (row: Measurement) => Boolean(row.quality && row.quality.scale <= 1.01)
  const rows = measured.map((row) => [
    row.item.key,
    row.item.format,
    row.size,
    scored(row) ? row.quality!.mae.toFixed(1) : '-',
    scored(row) ? row.quality!.blocked.toFixed(1) : '-',
    row.verdict,
  ])

  const widths = head.map((title, column) =>
    Math.max(title.length, ...rows.map((row) => row[column].length)),
  )
  const line = (cells: string[]) =>
    cells.map((cell, column) => cell.padEnd(widths[column])).join('  ').trimEnd()

  console.log(line(head))
  for (const row of rows) console.log(line(row))
}

async function main(): Promise<void> {
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    note('skipped: no display, so no window could open')
    return
  }
  if (!existsSync(client)) {
    throw new Error('no dist/ to serve. Run `npx vite build` first.')
  }
  if (!existsSync(bundle)) {
    throw new Error(`no shell bundle at ${bundle}. Build it first: npm run desktop:bundle`)
  }

  seed()
  note(`library seeded in ${work} for ${owner}@${origin}`)

  let server: ChildProcess | null = null
  let shell: ElectronApplication | null = null
  let api: APIRequestContext | null = null

  const shutdown = async () => {
    await shell?.close().catch(() => undefined)
    shell = null
    await api?.dispose().catch(() => undefined)
    api = null
    await stop(server)
    server = null
  }

  const interrupt = (code: number) => () => {
    void shutdown().finally(() => process.exit(code))
  }
  process.once('SIGINT', interrupt(130))
  process.once('SIGTERM', interrupt(143))

  try {
    server = startServer()
    await waitForHealth(server)
    note('the API answers')

    api = await request.newContext({ baseURL: origin })
    await apiSignIn(api)
    const seeded = await seedCovers(api)
    note(`${seeded.length} jackets imported`)

    const byTitle = new Map(seeded.map((entry) => [entry.title, entry]))
    const jackets = new Map<number, Buffer>()

    /* Chromium refuses its sandbox as root, which a container running this is;
       the sandbox stays on everywhere it can actually run (see `desktop.ts`) */
    const args = [bundle]
    if (process.getuid?.() === 0) args.push('--no-sandbox')

    shell = await _electron.launch({
      args,
      cwd: root,
      timeout: LAUNCH_TIMEOUT,
      env: {
        ...process.env,
        LIBRARY_URL: origin,
        /* its own profile: the run must not touch the owner's saved address,
           session, worker cache or Chromium data */
        XDG_CONFIG_HOME: join(work, 'xdg/config'),
        XDG_DATA_HOME: join(work, 'xdg/data'),
        XDG_CACHE_HOME: join(work, 'xdg/cache'),
      },
    })

    const gpu = await shell.evaluate(({ app }) => app.getGPUFeatureStatus())
    note(`GPU feature status: ${JSON.stringify(gpu)}`)
    if (gpu.gpu_compositing !== 'disabled_software') {
      note(
        `gpu_compositing is "${gpu.gpu_compositing}", so this machine does not composite in software; the pixel check still runs and still asserts`,
      )
    }

    const win = await shell.firstWindow()
    await signInOnPage(win)
    note('the shelf is signed in and on screen')

    const problems: string[] = []
    const measured: Measurement[] = []
    const withJacket = COVER_CASES.filter((item) => item.via !== 'none')

    const desktop = await win.evaluate(() => ({
      width: window.innerWidth,
      height: window.innerHeight,
    }))
    await measureShelf({
      win,
      api,
      items: withJacket,
      size: `${desktop.width}x${desktop.height}`,
      seeded: byTitle,
      jackets,
      problems,
      measured,
    })
    note(`${withJacket.length} jackets measured in the shell's window`)

    await checkGenerated(win, problems, measured)

    /*
     * The window is also a phone: the shelf repacks its rows, and a cover the
     * packer had to squeeze is the second place a downscale goes wrong. The
     * size is read back rather than trusted — a shell that refuses the resize
     * would otherwise be measured at desktop size and reported as a phone.
     */
    let phone: string | null = null
    try {
      await win.setViewportSize(PHONE)
      phone = `${PHONE.width}x${PHONE.height}`
    } catch (error) {
      note(`the shell refused the resize (${String(error)}); the extremes stay as measured above`)
    }

    if (phone !== null) {
      const actual = await win.evaluate(() => ({
        width: window.innerWidth,
        height: window.innerHeight,
      }))
      if (Math.abs(actual.width - PHONE.width) > 2 || Math.abs(actual.height - PHONE.height) > 2) {
        note(
          `the shell kept its window at ${actual.width}x${actual.height}; the extremes stay as measured above`,
        )
        phone = null
      }
    }

    if (phone !== null) {
      /* the shelf repacks its rows from a ResizeObserver, and the packer runs
         before the next paint: measuring into the desktop layout would read the
         wrong places at the right sizes */
      await win.evaluate(
        () =>
          new Promise<void>((done) => {
            requestAnimationFrame(() => requestAnimationFrame(() => done()))
          }),
      )

      const extremes = COVER_CASES.filter((item) =>
        (EXTREMES as readonly string[]).includes(item.key),
      )
      await measureShelf({
        win,
        api,
        items: extremes,
        size: phone,
        seeded: byTitle,
        jackets,
        problems,
        measured,
      })
      note(`${extremes.length} extremes re-measured at ${phone}`)
    }

    printTable(measured)

    if (problems.length > 0) {
      console.error(`\ndesktop-covers: ${problems.length} violation(s)`)
      for (const problem of problems) console.error(`  ${problem}`)
      process.exitCode = 1
      return
    }

    note('ok')
  } finally {
    await shutdown()
    rmSync(work, { recursive: true, force: true })
  }
}

main().catch((error: unknown) => {
  console.error(`desktop-covers: FAILED - ${error instanceof Error ? error.message : String(error)}`)
  if (serverLog.length) console.error(`\nserver log:\n${serverLog.join('')}`)
  process.exitCode = 1
})
