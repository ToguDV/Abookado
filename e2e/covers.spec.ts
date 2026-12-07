import {
  expect,
  request as apiRequest,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test'
import {
  measureCover,
  onLadder,
  pixelsOf,
  removeCovers,
  requestedWidth,
  seedCovers,
  servedCover,
  storedCover,
  violations,
  type Seeded,
} from './cover-fixtures.ts'
import { smoke, webOrigin } from './env'

/**
 * The shelf's jackets, measured in a real browser (ADR-0052).
 *
 * The cap in `server/import/cover.ts` exists because a compositor without a
 * working GPU does not filter an extreme downscale: it samples it point-wise,
 * and a 2100 px jacket painted into a 117 px box loses its engraving and steps
 * its title into blocks. A test on the stored file's dimensions would only
 * prove that the server did arithmetic. This one paints every jacket and
 * compares the pixels with what an ideal resampler would have made of the same
 * bytes (`e2e/cover-fixtures.ts`), so a cover that is small enough *and*
 * faithful passes, and one that is merely small does not.
 *
 * The three configurations are not thoroughness for its own sake: the artifact
 * is a property of the downscale ratio, which is the jacket's pixel count over
 * the box's *device* pixels, so 1×, 2× and 3× are three different ratios — and
 * a phone packs the covers at the smallest box the shelf ever draws.
 */

/**
 * The promise of ADR-0052, written as a literal on purpose.
 *
 * `envelopeViolation()` reads `COVER_MAX_EDGE` from the server module, so a
 * check built on it follows the cap wherever the cap moves: raise it and the
 * suite stays green while the artifact comes back. A test that takes its
 * expectation from the code under test proves only that the code agrees with
 * itself. If the cap is ever raised deliberately, this line and the ADR are
 * changed together, in one visible diff.
 */
const CONTRACT_MAX_EDGE = 1200

/**
 * What one jacket may cost on the wire. The stored file is the ceiling ADR-0052
 * measured; the rendition the ladder serves is a small fraction of it, but the
 * budget stays the promise for a client that asks for no width at all.
 */
const COVER_BYTE_BUDGET = 400 * 1024

/** A viewport and the device pixel ratio a jacket is painted into. */
type Layout = {
  /** the name a failure message gives the configuration */
  name: string
  viewport: { width: number; height: number }
  deviceScaleFactor: number
}

const DESKTOP: Layout = {
  name: 'desktop',
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 1,
}

/** A retina laptop: twice the device pixels behind the same CSS box. */
const RETINA: Layout = {
  name: 'desktop',
  viewport: { width: 1280, height: 900 },
  deviceScaleFactor: 2,
}

/** A phone: the narrowest shelf, the smallest covers, three device pixels each. */
const PHONE: Layout = {
  name: 'mobile',
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
}

const LAYOUTS: readonly Layout[] = [DESKTOP, RETINA, PHONE]

/**
 * The cases measured through the drawer as well as the shelf.
 *
 * The drawer draws the same bytes at 128×192 instead of the shelf's ~117–141:
 * a second box and a second ratio, which is where a resampler that happens to
 * work at one size stops working. Only the shapes at the ends of the range are
 * repeated — the 4k portrait, the 13:1 banner, the 1:13 strip, the single
 * pixel — because a drawer measurement costs a panel open and close.
 */
const DRAWER_CASES = [
  'huge-portrait',
  'huge-4k',
  'banner',
  'strip',
  'tiny-single',
  'pdf-owner-huge',
] as const

let seeded: Seeded[] | undefined
let api: APIRequestContext | undefined

/** The books this file imported. A missing matrix is a broken setup, not a result. */
function matrix(): Seeded[] {
  if (!seeded) throw new Error('the cover matrix was not seeded')
  return seeded
}

/* one library, one run: the shelf is seeded once and every configuration reads it */
test.describe.configure({ mode: 'serial' })

/**
 * The imports happen once for the file, not once per configuration: twenty-four
 * books through the real API cost seconds (a 4000×6000 jacket is rendered,
 * sent, decoded and re-encoded), and all three configurations read the same
 * shelf. `request` is test-scoped, so a hook creates its own context.
 */
test.beforeAll(async () => {
  test.setTimeout(180_000)
  api = await apiRequest.newContext({ baseURL: webOrigin })
  const login = await api.post('/api/auth/login', {
    data: { username: smoke.user, password: smoke.password },
  })
  expect(login.ok(), 'the owner could not sign in to seed the matrix').toBe(true)
  seeded = await seedCovers(api)
})

test.afterAll(async () => {
  if (api && seeded) await removeCovers(api, seeded)
  await api?.dispose()
})

/** A shelf by its heading: the library also draws a "Continue reading" rail. */
function shelf(page: Page, title: string) {
  return page.locator('section').filter({ has: page.getByRole('heading', { name: title }) })
}

/** `huge-4k @ desktop 1280×900 dpr2 (epub)`: the case, where it was drawn, what it is. */
function labelOf(entry: Seeded, layout: Layout, place: string): string {
  const { key, format } = entry.item
  const { width, height } = layout.viewport
  return `${key} @ ${place} ${width}×${height} dpr${layout.deviceScaleFactor} (${format})`
}

/** Playwright's failures are multi-line; a collected report needs the first sentence. */
function firstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.split('\n')[0]
}

/**
 * A context signed in as the owner, on the shelf. The device pixel ratio
 * belongs to the context, so each configuration needs its own; signing in
 * through the API rather than the form keeps this file about pixels — the gate
 * itself is `app.spec.ts`'s subject.
 */
async function openLibrary(
  browser: Browser,
  layout: Layout,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    baseURL: webOrigin,
    viewport: layout.viewport,
    deviceScaleFactor: layout.deviceScaleFactor,
  })

  const login = await context.request.post(`${webOrigin}/api/auth/login`, {
    data: { username: smoke.user, password: smoke.password },
  })
  if (!login.ok()) throw new Error(`the owner could not sign in: ${login.status()}`)

  const page = await context.newPage()
  await page.goto(webOrigin)
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()

  /* the catalogue and not the empty state: the matrix is standing on the shelf
     before anything is measured, so a slow answer fails here and not as a
     jacket that "never loaded" twenty-two times */
  await expect(
    shelf(page, 'All books').getByRole('button', {
      name: `Open ${matrix()[0].title}`,
      exact: true,
    }),
  ).toBeVisible()

  /* The shelf packs its rows against a width measured after mount: the first
     frame has one row, the next has three, and every jacket moves. Waiting for
     the section's height to stop changing is what keeps the camera on the
     jacket it is about to photograph. */
  let previous = -1
  await expect
    .poll(async () => {
      const box = await shelf(page, 'All books').boundingBox()
      const height = box?.height ?? -2
      const settled = Math.abs(height - previous) < 1
      previous = height
      return settled
    })
    .toBe(true)

  return { context, page }
}

/**
 * The jacket, decoded and in the middle of the viewport.
 *
 * `loading="lazy"` is why the scroll comes first: an offscreen cover has not
 * asked the server for its bytes yet, and a screenshot taken before the load
 * would photograph the generated jacket underneath. The centre is deliberate —
 * a cover tucked under the sticky header would be photographed through it — and
 * the scroll is instant, because the document is `scroll-behavior: smooth` and
 * a screenshot taken mid-glide frames the wrong band of the shelf.
 */
async function jacketOnScreen(jacket: Locator) {
  await jacket.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }))

  /*
   * `decode()`, not `naturalWidth`: with a `srcSet` the DOM reports the
   * intrinsic size density-corrected, so a 1×1 jacket painted into a 122 px box
   * answers `0` — the same number a jacket that never arrived answers, which is
   * exactly the ambiguity this wait used to resolve (ADR-0053).
   */
  await expect
    .poll(() =>
      jacket.evaluate(async (element) => {
        try {
          await (element as HTMLImageElement).decode()
          return true
        } catch {
          return false
        }
      }),
    )
    .toBe(true)

  /* `decode()` resolves when the image owns a frame, not when the compositor
     has put that frame on the screen: two animation frames is the shortest
     wait that lets the paint the test is about to photograph land */
  await jacket.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      }),
  )
}

/**
 * A panel slides in for 0.4 s. A screenshot taken mid-flight frames the page
 * behind it instead of the jacket, so the element's own animations are allowed
 * to finish first: the drawer is a portal, and its transition is not the page's.
 */
async function settle(locator: Locator) {
  await locator.evaluate(async (element) => {
    const animations = element.getAnimations({ subtree: true })
    await Promise.allSettled(animations.map((animation) => animation.finished))
  })
}

/**
 * The painted jacket against an ideal resample of the bytes the server sent.
 *
 * The subject is the `<img>` itself: an element screenshot is the compositor's
 * own pixels (verified against an X11 grab on the software path), while a page
 * screenshot would also carry the ring, the rounded corner and anything the
 * reading rail paints on top.
 *
 * Two byte streams are kept apart here, because the ladder made them different
 * things (ADR-0053): the *stored* jacket, which ADR-0052 caps, and the
 * *rendition* the browser asked for and painted. The cap is asserted on the
 * file, the fidelity on the rendition — comparing a 448 px rendition with a
 * Lanczos of the 1200 px file would measure the ladder, not the paint.
 */
async function auditJacket(options: {
  jacket: Locator
  stored: Buffer
  served: { url: string; bytes: Buffer }
  label: string
  deviceScaleFactor: number
}): Promise<string[]> {
  const { jacket, stored, served, label, deviceScaleFactor } = options
  const problems: string[] = []

  /* the ADR's number, not the server's constant: see CONTRACT_MAX_EDGE */
  const persisted = await pixelsOf(stored)
  const longest = Math.max(persisted.width, persisted.height)
  if (longest > CONTRACT_MAX_EDGE) {
    problems.push(
      `${label}: stored ${persisted.width}×${persisted.height}, a longest edge of ${longest} px over the ${CONTRACT_MAX_EDGE} px promise`,
    )
  }

  for (const [what, bytes] of [
    ['stored', stored],
    ['served', served.bytes],
  ] as const) {
    if (bytes.length > COVER_BYTE_BUDGET) {
      problems.push(
        `${label}: ${Math.round(bytes.length / 1024)} KiB ${what}, over the ${COVER_BYTE_BUDGET / 1024} KiB budget`,
      )
    }
  }

  const box = await jacket.boundingBox()
  if (!box) throw new Error(`${label}: the jacket has no box`)

  /*
   * The client has to ask for the size it paints. Handed the stored file, a
   * 1200 px jacket reduced into a 117 px box is the artifact ADR-0052 is about;
   * the ladder exists so that reduction never happens. Two is the slack the
   * rungs leave — the furthest of them is 1.4× the box it is painted into.
   */
  const needed = Math.ceil(box.width * deviceScaleFactor)
  const asked = requestedWidth(served.url)
  if (asked === null) {
    problems.push(`${label}: asked for the jacket without a width (${served.url})`)
  } else {
    if (!onLadder(asked)) problems.push(`${label}: ?w=${asked} is not on the ladder`)
    if (asked > needed * 2) {
      problems.push(`${label}: asked for ${asked} px to paint ${needed} device px`)
    }
  }

  const shown = await jacket.screenshot()

  try {
    const quality = await measureCover({ shown, stored: served.bytes })
    problems.push(...violations(quality, label))
  } catch (error) {
    problems.push(`${label}: the painted pixels could not be measured (${firstLine(error)})`)
  }

  return problems
}

/**
 * The two books that carry no jacket at all. They are the other half of the
 * contract: the generated art has to stand on the shelf by itself — not an
 * empty shell, not a broken-image frame — because that is what a library of
 * AZW3 files looks like.
 */
async function generatedJacketProblems(page: Page, layout: Layout): Promise<string[]> {
  const problems: string[] = []

  for (const entry of matrix()) {
    if (entry.item.via !== 'none') continue
    const label = labelOf(entry, layout, layout.name)
    const card = shelf(page, 'All books').getByRole('button', {
      name: `Open ${entry.title}`,
      exact: true,
    })

    if ((await card.count()) === 0) {
      problems.push(`${label}: no cover on the shelf`)
      continue
    }
    if (!(await card.isVisible())) {
      problems.push(`${label}: the cover is not visible`)
      continue
    }

    await card.scrollIntoViewIfNeeded()
    const images = await card.locator('img').count()
    if (images > 0) {
      problems.push(`${label}: ${images} image(s) drawn for a book that has none`)
    }

    const box = await card.boundingBox()
    if (!box) problems.push(`${label}: the generated jacket has no box`)
    else if (box.width <= 40 || box.height <= 60) {
      problems.push(
        `${label}: the generated jacket is ${Math.round(box.width)}×${Math.round(box.height)} CSS px, too small to stand on a shelf`,
      )
    }
  }

  return problems
}

/** Every jacket on the shelf at one layout, every failure in one list. */
async function shelfProblems(browser: Browser, layout: Layout): Promise<string[]> {
  const { context, page } = await openLibrary(browser, layout)
  const problems: string[] = []

  try {
    for (const entry of matrix()) {
      if (entry.item.via === 'none') continue
      const label = labelOf(entry, layout, layout.name)
      const jacket = shelf(page, 'All books')
        .getByRole('button', { name: `Open ${entry.title}`, exact: true })
        .locator('img')

      /* one broken jacket must not hide the other twenty-one: a missing image
         or a refused cover joins the list instead of ending the run */
      try {
        await jacketOnScreen(jacket)
        problems.push(
          ...(await auditJacket({
            jacket,
            stored: await storedCover(context.request, entry.id),
            served: await servedCover(context.request, jacket),
            label,
            deviceScaleFactor: layout.deviceScaleFactor,
          })),
        )
      } catch (error) {
        problems.push(`${label}: ${firstLine(error)}`)
      }
    }

    problems.push(...(await generatedJacketProblems(page, layout)))
  } finally {
    await context.close()
  }

  return problems
}

for (const layout of LAYOUTS) {
  test(`every jacket is filtered, not point-sampled, at ${layout.name} ${layout.viewport.width}×${layout.viewport.height} ${layout.deviceScaleFactor}×`, async ({
    browser,
  }) => {
    const problems = await shelfProblems(browser, layout)
    expect(problems, `jackets on the shelf at ${layout.deviceScaleFactor}×`).toEqual([])
  })
}

/**
 * The drawer, at the retina desktop: 128×192 CSS px, a narrower box than the
 * widest shelf jacket, so a jacket that survives the shelf is not thereby proof
 * here.
 * Six cases rather than all twenty-two — the ends of the shape range are where
 * a resampler fails, and each drawer costs an open and a close.
 */
test('the drawer paints a jacket as faithfully as the shelf', async ({ browser }) => {
  const layout = RETINA
  const { context, page } = await openLibrary(browser, layout)
  const problems: string[] = []

  try {
    for (const key of DRAWER_CASES) {
      const entry = matrix().find((candidate) => candidate.item.key === key)
      if (!entry) throw new Error(`the matrix has no ${key} case`)

      const label = labelOf(entry, layout, 'drawer')
      const card = shelf(page, 'All books').getByRole('button', {
        name: `Open ${entry.title}`,
        exact: true,
      })
      const drawer = page.getByRole('dialog', { name: entry.title, exact: true })

      try {
        await card.click()
        await expect(drawer).toBeVisible()
        await settle(drawer)

        const jacket = drawer.locator('img')
        await jacketOnScreen(jacket)
        problems.push(
          ...(await auditJacket({
            jacket,
            stored: await storedCover(context.request, entry.id),
            served: await servedCover(context.request, jacket),
            label,
            deviceScaleFactor: layout.deviceScaleFactor,
          })),
        )
      } catch (error) {
        problems.push(`${label}: ${firstLine(error)}`)
      } finally {
        /* the focus trap owns Escape, and the panel has to be gone before the
           next card is clicked; the mouse leaves the card so its hover lift
           does not animate under the next measurement */
        await page.keyboard.press('Escape')
        await page.mouse.move(0, 0)
      }

      await expect(drawer, `${label}: Escape left the drawer open`).toHaveCount(0)
    }
  } finally {
    await context.close()
  }

  expect(problems, 'jackets on the drawer at 2×').toEqual([])
})
