import { randomUUID } from 'node:crypto'
import { expect, test, type Frame, type Page } from '@playwright/test'
import Database from 'better-sqlite3'
import { resolve } from 'node:path'
import { openDatabase } from '../server/db.ts'
import { buildEpub, buildFixedLayoutEpub, buildReadableEpub, buildReadablePdf, TINY_GIF } from '../server/test/fixtures.ts'
import { smoke, webOrigin } from './env'

/**
 * The smoke suite: the real client, the real API, the real engine, files built
 * to spec. Everything here was verified by hand once — the point of the file is
 * that nobody has to verify it by hand again.
 *
 * It cannot look inside the reader's own chrome: `foliate-view` attaches a
 * closed shadow root. What it can see is what a person sees — the toolbar
 * readout, the text the engine laid out in its content frame, the page's own
 * document (a `blob:` iframe, which is where a PDF's text layer and highlight
 * painter live), the shelf after the fact — and that turns out to be enough to
 * tell "the book opened" from "the spinner stopped".
 */

const EPUB_TITLE = 'Smoke EPUB'
const FXL_TITLE = 'Smoke Fixed EPUB'
const PDF_TITLE = 'Smoke PDF'
/** The same fixture with a comment after the header, so objects sit megabytes in. */
const PADDED_PDF_TITLE = 'Padded PDF'
const PADDED_PDF_PADDING = 4 * 1024 * 1024

/** The toolbar readout: `12%` in a flowable book, `1 / 3` in a PDF, `—` before the first page. */
function counter(page: Page) {
  return page.locator('footer').getByText(/^(\d+%|\d+ \/ \d+)$/).first()
}

/**
 * The text the engine actually laid out. Foliate renders a book in a `blob:`
 * iframe, so this reads the book, not the chrome around it.
 */
async function readerText(page: Page) {
  const frames = page.frames().filter((frame) => frame.url().startsWith('blob:'))
  const texts = await Promise.all(
    frames.map((frame) => frame.locator('body').innerText().catch(() => '')),
  )
  return texts.join('\n')
}

/**
 * The frame of the page on screen. A PDF page is an iframe pdf.js fills with a
 * blob document: the canvas, the text layer and the highlight painter are all
 * inside it.
 */
function pageFrame(page: Page) {
  const frame = page.frames().find((candidate) => candidate.url().startsWith('blob:'))
  if (!frame) throw new Error('the reader has no page frame yet')
  return frame
}

/** The rects the reader painted into the page: zero means nothing was drawn. */
function paintedRects(page: Page) {
  return pageFrame(page).evaluate(() => document.querySelectorAll('body > svg rect').length)
}

/**
 * A selection over the first runs of a PDF's text layer, left the way a person
 * leaves one: a DOM range plus the `mouseup` the reader listens for. Dragging
 * with the mouse across pdf.js spans is not reproducible enough for a smoke
 * test; the reader's contract is the range and the event, not the gesture.
 */
async function selectPageText(page: Page) {
  await expect
    .poll(() => pageFrame(page).locator('.textLayer span').count())
    .toBeGreaterThan(3)

  await pageFrame(page).evaluate(() => {
    const spans = [...document.querySelectorAll('.textLayer span')].filter(
      (span) => span.firstChild && span.textContent,
    )
    const range = document.createRange()
    range.setStart(spans[0].firstChild!, 0)
    const last = spans[Math.min(2, spans.length - 1)]
    range.setEnd(last.firstChild!, last.textContent!.length)

    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
}

/**
 * The section on screen. A book lays every section it has loaded side by side,
 * so the one to select in is the one with the most of itself inside the
 * viewport, not merely the last one that overlaps a pixel of it.
 */
async function visibleBookFrame(page: Page): Promise<Frame> {
  const viewport = page.viewportSize() ?? { width: 1280, height: 800 }
  let visible: Frame | null = null

  /* A turn made mid-book can land on a section whose frame is still being
     built: the iframe is gone for a moment, and throwing here turns a slow
     layout into a failure. Wait for a frame that is both on screen and has
     text, then hand it back. */
  await expect
    .poll(
      async () => {
        let best: Frame | null = null
        let onScreen = 0
        for (const frame of page
          .frames()
          .filter((candidate) => candidate.url().startsWith('blob:'))) {
          const box = await (await frame.frameElement()).boundingBox()
          if (!box) continue
          const width = Math.min(box.x + box.width, viewport.width) - Math.max(box.x, 0)
          const height = Math.min(box.y + box.height, viewport.height) - Math.max(box.y, 0)
          const area = width > 0 && height > 0 ? width * height : 0
          if (area > onScreen) {
            onScreen = area
            best = frame
          }
        }
        visible = best
        return best !== null && (await best.locator('p').count()) > 0
      },
      { timeout: 20_000, intervals: [200] },
    )
    .toBe(true)

  return visible!
}

/**
 * A selection over the first words of a paragraph, left the way a person leaves
 * one: a DOM range plus the `mouseup` the reader listens for in the book's own
 * document.
 */
async function selectBookText(page: Page) {
  const visible = await visibleBookFrame(page)
  await visible.evaluate(() => {
    const paragraph = document.querySelector('p')
    const text = paragraph?.firstChild
    if (!text?.textContent) throw new Error('the first paragraph has no text')

    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, Math.min(24, text.textContent.length))

    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  })
}

async function signIn(page: Page) {
  await page.goto('/')
  await page.getByLabel('Username', { exact: true }).fill(smoke.user)
  await page.getByLabel('Password', { exact: true }).fill(smoke.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
}

/** Import dialog → the file input → the row reaching 100% → the dialog closed. */
async function importBook(page: Page, name: string, bytes: Buffer) {
  await page.getByRole('button', { name: 'Import' }).click()
  await page.locator('input[type="file"]').setInputFiles({
    name,
    mimeType: name.endsWith('.epub') ? 'application/epub+zip' : 'application/pdf',
    buffer: bytes,
  })
  await expect(page.getByRole('dialog').getByText(name)).toBeVisible()
  await expect(page.getByRole('dialog').getByLabel('Uploaded')).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

/** Ready means it has a page to show, not that the file arrived. */
async function waitForReader(page: Page) {
  await expect(counter(page)).not.toHaveText('—')
  await expect(page.getByRole('button', { name: 'Close reader' })).toBeVisible()
}

/** A shelf by its heading: the library renders two of them, and they behave differently. */
function shelf(page: Page, title: string) {
  return page.locator('section').filter({ has: page.getByRole('heading', { name: title }) })
}

/** The catalogue shelf opens the drawer, and the drawer opens the reader. */
async function openReader(page: Page, title: string) {
  await shelf(page, 'All books').getByRole('button', { name: `Open ${title}` }).click()
  await page.getByRole('button', { name: 'Read' }).click()
  await waitForReader(page)
}

/** The Continue reading rail opens the book directly: it is the way back in. */
async function openReaderFromRail(page: Page, title: string) {
  await shelf(page, 'Continue reading').getByRole('button', { name: `Open ${title}` }).click()
  await waitForReader(page)
}

/* one library, one run: the specs share the books they import */
test.describe.configure({ mode: 'serial' })

test('the shelf is closed until the owner signs in', async ({ page }) => {
  await page.goto('/')

  /* the gate: nothing of the library is on screen before a session exists */
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toHaveCount(0)

  await page.getByLabel('Username', { exact: true }).fill(smoke.user)
  await page.getByLabel('Password', { exact: true }).fill('not-the-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()

  await page.getByLabel('Password', { exact: true }).fill(smoke.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
  await expect(page.getByText(`signed in as ${smoke.user}`)).toBeVisible()

  /* A sign-out is a request, and one that never arrives has ended nothing: the
   * cookie still resolves, so the shelf stays and says why (ADR-0081). */
  await page.route('**/api/auth/logout', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: '{"error":"server_error"}',
    }),
  )
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: 'still signed in' })).toBeVisible()

  /* with the API answering again, the same tap ends the session */
  await page.unroute('**/api/auth/logout')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toHaveCount(0)
})

test('an EPUB is imported, read and remembered', async ({ page }) => {
  await signIn(page)

  await expect(page.getByText('Your shelf is empty')).toBeVisible()
  await importBook(page, 'smoke-book.epub', buildReadableEpub({ title: EPUB_TITLE }))

  /* it stands on the shelf with the metadata the file carried */
  await expect(
    shelf(page, 'All books').getByRole('button', { name: `Open ${EPUB_TITLE}` }),
  ).toBeVisible()
  await expect(page.getByText('1 book ·')).toBeVisible()

  await openReader(page, EPUB_TITLE)

  /* the engine laid out the first chapter of the file, not a placeholder */
  await expect.poll(() => readerText(page)).toContain('Chapter 1')
  await expect.poll(() => readerText(page)).toContain('A library is a slow machine')

  /* a flowable book paginates: the readout is a percentage and a page turn moves it */
  const first = await counter(page).innerText()
  expect(first).toMatch(/^\d+%$/)
  await page.getByRole('button', { name: 'Next location' }).click()
  await expect(counter(page)).not.toHaveText(first)

  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()

  /* the position survived the engine, the debounce and a round trip to SQLite —
     and the rail is the way back into the book */
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Continue reading' })).toBeVisible()

  await openReaderFromRail(page, EPUB_TITLE)
  await expect.poll(() => readerText(page)).toContain('Chapter 1')

  /* the contents come from the file's own nav document, and they navigate */
  await page.getByRole('button', { name: 'Table of contents' }).click()
  await expect(page.getByRole('button', { name: 'Chapter 3' })).toBeVisible()
  await page.getByRole('button', { name: 'Chapter 3' }).click()
  await expect.poll(() => readerText(page)).toContain('Chapter 3')
})

/**
 * On a phone a long press selects a word and ends there: no `mouseup` is
 * dispatched for the gesture, and the browser reports the selection through
 * `selectionchange` alone. The palette used to hang off `mouseup` only, so a
 * highlight could not be started at all on the device most reading happens on.
 * The gesture is driven whole — touchstart, the selection, touchend — because
 * that is the branch the engine also answers: its paginator snaps on touchend
 * in a frame and emits a relocate, and a same-page snap must not tear the
 * palette down while a real page turn still does (ADR-0057).
 */
test('a touch selection opens the palette and survives the engine snap', async ({ page }) => {
  await signIn(page)
  await openReader(page, EPUB_TITLE)

  const frame = await visibleBookFrame(page)
  await frame.evaluate(() => {
    document.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }),
    )
    const touch = new Touch({
      identifier: 1,
      target: document.body,
      clientX: 24,
      clientY: 24,
      screenX: 24,
      screenY: 24,
    })
    document.dispatchEvent(
      new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        touches: [touch],
        changedTouches: [touch],
      }),
    )

    const text = document.querySelector('p')?.firstChild
    if (!text?.textContent) throw new Error('the first paragraph has no text')
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, Math.min(24, text.textContent.length))

    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange', { bubbles: true }))
    document.dispatchEvent(
      new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        changedTouches: [touch],
      }),
    )
  })

  const palette = page.getByRole('toolbar', { name: 'Add annotation' })
  await expect(palette).toBeVisible()

  /* a touch takes no focus: the finger may still be on a selection handle, so
   * the document's focused element is never inside the palette */
  await expect
    .poll(() =>
      page.evaluate(() => {
        const bar = document.querySelector('[role="toolbar"]')
        return bar ? bar.contains(document.activeElement) : null
      }),
    )
    .toBe(false)

  /* The WebKit ordering: the reader's touchend read lands first (above), then
   * the engine's snap answers with a relocate for the same page. Synthesized
   * from the view's own lastLocation — the relocate a snap that stayed on the
   * page emits — because the frame in which the real snap fires is the
   * browser's to schedule. */
  await page.evaluate(() => {
    const view = document.querySelector('foliate-view') as (Element & {
      lastLocation?: unknown
    }) | null
    if (!view?.lastLocation) throw new Error('the view has no location to snap back to')
    view.dispatchEvent(new CustomEvent('relocate', { detail: view.lastLocation }))
  })
  await expect(palette).toBeVisible()

  /* Escape inside the book frame, with the palette open and unfocused, closes
   * the palette — the next Escape is the reader's. It used to reach the
   * frame's key handler and close the reader over the open palette. */
  await frame.evaluate(() => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    )
  })
  await expect(palette).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Close reader' })).toBeVisible()

  /* A read still pending when the page really turns must not reopen the
   * palette with the previous page's selection: the selectionchange below
   * schedules the 250 ms read, and the relocate after it is a different
   * page's CFI, so the read aborts when its timer fires. */
  await frame.evaluate(() => {
    const text = document.querySelector('p')?.firstChild
    if (!text?.textContent) throw new Error('the first paragraph has no text')
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, Math.min(24, text.textContent.length))
    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange', { bubbles: true }))
  })
  await page.evaluate(() => {
    const view = document.querySelector('foliate-view') as (Element & {
      lastLocation?: { cfi: string }
    }) | null
    if (!view?.lastLocation) throw new Error('the view has no location to turn from')
    view.dispatchEvent(
      new CustomEvent('relocate', {
        detail: { ...view.lastLocation, cfi: `${view.lastLocation.cfi}x` },
      }),
    )
  })
  await page.waitForTimeout(400)
  await expect(palette).toHaveCount(0)

  /* restore the real position before leaving: the fabricated CFI above is the
   * pending progress until the view's own location overwrites it */
  await page.evaluate(() => {
    const view = document.querySelector('foliate-view') as (Element & {
      lastLocation?: unknown
    }) | null
    if (!view?.lastLocation) throw new Error('the view has no location to restore')
    view.dispatchEvent(new CustomEvent('relocate', { detail: view.lastLocation }))
  })

  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

/**
 * Moving a touch handle fires `selectionchange` in a burst, and the palette
 * waits 250 ms for it to settle. A colour tapped inside that window must save
 * the range after the last move, not the range the palette opened with: the
 * palette actions read the live selection at the tap (ADR-0057).
 */
test('a colour tapped while a touch selection settles saves the latest range', async ({
  page,
}) => {
  await signIn(page)
  await openReader(page, EPUB_TITLE)

  const before = await storedAnnotations(page, EPUB_TITLE)

  const frame = await visibleBookFrame(page)
  await frame.evaluate(() => {
    document.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }),
    )
    const touch = new Touch({
      identifier: 1,
      target: document.body,
      clientX: 24,
      clientY: 24,
      screenX: 24,
      screenY: 24,
    })
    document.dispatchEvent(
      new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        touches: [touch],
        changedTouches: [touch],
      }),
    )
    const text = document.querySelector('p')?.firstChild
    if (!text?.textContent) throw new Error('the first paragraph has no text')
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, Math.min(24, text.textContent.length))
    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange', { bubbles: true }))
    document.dispatchEvent(
      new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        changedTouches: [touch],
      }),
    )
  })

  const palette = page.getByRole('toolbar', { name: 'Add annotation' })
  await expect(palette).toBeVisible()

  /* the handle moves to the second paragraph: `selectionchange` schedules the
   * 250 ms settle read, and the tap lands inside it */
  await frame.evaluate(() => {
    const text = document.querySelectorAll('p')[1]?.firstChild
    if (!text?.textContent) throw new Error('the second paragraph has no text')
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, Math.min(24, text.textContent.length))
    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange', { bubbles: true }))
  })
  /* clicked in the app document directly: a locator click's actionability
   * waits could pass the debounce window and let the settle read land first,
   * which would save the new range without proving the tap read it live */
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('[aria-label="moss highlight"]')?.click()
  })

  await expect(palette).toHaveCount(0)
  await expect
    .poll(async () => (await storedAnnotations(page, EPUB_TITLE)).length)
    .toBe(before.length + 1)
  const added = (await storedAnnotations(page, EPUB_TITLE)).filter(
    (annotation) => !before.some((prior) => prior.id === annotation.id),
  )
  expect(added).toHaveLength(1)
  /* the paragraph number depends on the resumed chapter, so the sentences are
   * the assertion: the fresh range, not the one the palette opened with */
  expect(added[0].excerpt).toContain('The page turns under')
  expect(added[0].excerpt).not.toContain('A library is a slow')

  /* remove it again: later specs count this book's annotations absolutely */
  await page.getByRole('button', { name: 'Annotations' }).click()
  const card = page
    .getByRole('dialog', { name: 'Annotations' })
    .getByRole('article')
    .filter({ hasText: 'The page turns under' })
  await card.getByRole('button', { name: 'Delete annotation' }).click()
  await page
    .getByRole('dialog', { name: 'Delete this annotation?' })
    .getByRole('button', { name: 'Delete annotation' })
    .click()
  await expect
    .poll(async () => (await storedAnnotations(page, EPUB_TITLE)).length)
    .toBe(before.length)
})

/**
 * `visibleBookFrame`, retried: a page turn swaps the section frame underfoot,
 * and reading the frame list mid-swap can detach the very frame being
 * measured. The gesture tests fetch the frame right after turning.
 */
async function visibleBookFrameStable(page: Page): Promise<Frame> {
  let lastError: unknown
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      return await visibleBookFrame(page)
    } catch (error) {
      lastError = error
      await page.waitForTimeout(250)
    }
  }
  throw lastError
}

/**
 * The toolbar counter as the tests read it: an empty string while the footer
 * has not rendered, which callers treat as "unchanged" rather than a turn.
 */
async function counterTextOf(page: Page): Promise<string> {
  try {
    return (await counter(page).textContent({ timeout: 2000 }))?.trim() ?? ''
  } catch {
    return ''
  }
}

/**
 * Lands the book on a page past the first one of Chapter 2 and returns the
 * counter there. The resume position is whatever the last test saved, and a
 * turn requested while a section lays out is dropped by the engine, so both
 * the landing and the turns are verified rather than assumed: the landing by
 * the visible frame's heading, and "past the first page" by the counter
 * having moved off the chapter's first-page value — the precondition the
 * backward-snap and backward-selection gestures need to be observable at all.
 */
async function turnToMidChapter2(page: Page): Promise<string> {
  const turnNext = async () => {
    await visibleBookFrameStable(page)
    const beforeText = await counterTextOf(page)
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await page.getByRole('button', { name: 'Next location' }).click({ timeout: 5000 })
      try {
        await expect
          .poll(async () => (await counterTextOf(page)) || beforeText, { timeout: 3000 })
          .not.toBe(beforeText)
        return
      } catch {
        /* the turn was dropped: click again */
      }
    }
    throw new Error('the page did not turn')
  }

  await page.getByRole('button', { name: 'Table of contents' }).click()
  await page.getByRole('button', { name: 'Chapter 2' }).click()
  await expect
    .poll(async () => {
      const frame = await visibleBookFrameStable(page).catch(() => null)
      if (!frame) return ''
      try {
        return await frame.evaluate(() => document.querySelector('h1')?.textContent ?? '')
      } catch {
        return ''
      }
    })
    .toContain('Chapter 2')

  await expect.poll(() => counterTextOf(page)).toBeTruthy()
  const landing = await counterTextOf(page)
  for (let turn = 0; turn < 4; turn += 1) {
    const settled = await counterTextOf(page)
    if (settled && settled !== landing) return settled
    await turnNext()
  }
  throw new Error('never reached the middle of Chapter 2')
}

/**
 * Dragging a touch handle keeps the finger down for the whole gesture: the
 * palette must stay hidden until the selection settles after the lift, and
 * the engine must not answer the drag's touches with a scroll/snap of its
 * own — a rightward drift on lift used to snap back a page (or a section),
 * destroying the range being adjusted. The gesture is driven whole:
 * pointerdown and touchstart, selectionchange bursts as the handle moves,
 * touchmoves, and only then touchend. Page identity is the toolbar counter,
 * the observable the import test already trusts.
 */
test('moving a touch handle does not turn the page or show the palette', async ({ page }) => {
  await signIn(page)
  await openReader(page, EPUB_TITLE)
  const settled = await turnToMidChapter2(page)
  expect(settled).toMatch(/^\d+%$/)

  const frame = await visibleBookFrameStable(page)
  const palette = page.getByRole('toolbar', { name: 'Add annotation' })

  await frame.evaluate(() => {
    document.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }),
    )
    const touch = new Touch({
      identifier: 1,
      target: document.body,
      clientX: 300,
      clientY: 300,
      screenX: 300,
      screenY: 300,
    })
    document.dispatchEvent(
      new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        touches: [touch],
        changedTouches: [touch],
      }),
    )
    const paragraphs = document.querySelectorAll('p')
    const start = paragraphs[0]?.firstChild
    const end = paragraphs[1]?.firstChild
    if (!start?.textContent || !end?.textContent) throw new Error('no paragraphs to select')
    const range = document.createRange()
    range.setStart(start, 0)
    range.setEnd(end, Math.min(4, end.textContent.length))
    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange', { bubbles: true }))
  })

  /* the handle drags down and to the right, the selection grows with it, and
   * the finger lifts at the end */
  await frame.evaluate(() => {
    const end = document.querySelectorAll('p')[1]?.firstChild
    if (!end?.textContent) throw new Error('no second paragraph to grow into')
    const selection = document.getSelection()!
    for (const [x, y, offset] of [
      [330, 330, 8],
      [362, 366, 14],
      [396, 402, 20],
    ] as const) {
      const touch = new Touch({
        identifier: 1,
        target: document.body,
        clientX: x,
        clientY: y,
        screenX: x,
        screenY: y,
      })
      document.dispatchEvent(
        new TouchEvent('touchmove', {
          bubbles: true,
          cancelable: true,
          touches: [touch],
          changedTouches: [touch],
        }),
      )
      const range = document.createRange()
      range.setStart(document.querySelectorAll('p')[0].firstChild!, 0)
      range.setEnd(end, Math.min(offset, end.textContent.length))
      selection.removeAllRanges()
      selection.addRange(range)
      document.dispatchEvent(new Event('selectionchange', { bubbles: true }))
    }
    const touch = new Touch({
      identifier: 1,
      target: document.body,
      clientX: 396,
      clientY: 402,
      screenX: 396,
      screenY: 402,
    })
    document.dispatchEvent(
      new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        changedTouches: [touch],
      }),
    )
  })

  await page.waitForTimeout(700)
  await expect.poll(() => counterTextOf(page), { timeout: 8000 }).toBe(settled)
  await expect(palette).toBeVisible()

  /* a new grab whose selectionchange settles while the finger is still down:
   * the 250 ms read must not reopen the palette over the moving handle */
  await frame.evaluate(() => {
    document.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }),
    )
    const touch = new Touch({
      identifier: 1,
      target: document.body,
      clientX: 300,
      clientY: 300,
      screenX: 300,
      screenY: 300,
    })
    document.dispatchEvent(
      new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        touches: [touch],
        changedTouches: [touch],
      }),
    )
    document.dispatchEvent(new Event('selectionchange', { bubbles: true }))
  })
  await page.waitForTimeout(400)
  await expect(palette).toHaveCount(0)
  await frame.evaluate(() => {
    const touch = new Touch({
      identifier: 1,
      target: document.body,
      clientX: 300,
      clientY: 300,
      screenX: 300,
      screenY: 300,
    })
    document.dispatchEvent(
      new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        changedTouches: [touch],
      }),
    )
  })

  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

/**
 * Grabbing the handle of a selection that starts at the top of the page can
 * place the focus a momentary step behind the anchor — a backward selection
 * reaching into the previous page. A pause to aim at the handle must not let
 * the engine answer that transient with a page turn that destroys the frame
 * under the finger: a selection change under a held finger never turns the
 * page at all — on a live input stream a real drag accumulates changes past
 * any count within moments (ADR-0060).
 */
test('a touch pause on a handle at the top of a page does not turn back', async ({ page }) => {
  await signIn(page)
  await openReader(page, EPUB_TITLE)
  const settled = await turnToMidChapter2(page)
  expect(settled).toMatch(/^\d+%$/)

  const frame = await visibleBookFrameStable(page)
  await frame.evaluate(() => {
    document.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }),
    )
    const paragraphs = [...document.querySelectorAll('p')]
    const first = paragraphs[0]?.firstChild
    const last = paragraphs[paragraphs.length - 1]?.firstChild
    if (!first?.textContent || !last?.textContent) throw new Error('no paragraphs to select')
    /* backward: anchor at the chapter end, focus at its very first word,
     * which sits before the visible range of the page on screen */
    document.getSelection()!.setBaseAndExtent(last, last.textContent.length, first, 0)
    document.dispatchEvent(new Event('selectionchange', { bubbles: true }))
  })

  await page.waitForTimeout(1100)
  await expect.poll(() => counterTextOf(page), { timeout: 8000 }).toBe(settled)

  await frame.evaluate(() => {
    const touch = new Touch({
      identifier: 1,
      target: document.body,
      clientX: 300,
      clientY: 300,
      screenX: 300,
      screenY: 300,
    })
    document.dispatchEvent(
      new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        changedTouches: [touch],
      }),
    )
  })
  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

/**
 * Page swipes answer every touchmove the engine sees, so a jittery lift must
 * not snap a page away — but the page has to follow the finger from the
 * first few pixels, a thumb's diagonal arc must still swipe, and a slow
 * deliberate drag must turn by its travel rather than bounce back for want
 * of a flick (ADR-0062 retunes ADR-0059's thresholds).
 */
test('a small accidental swipe snaps back, a slow diagonal one turns the page', async ({
  page,
}) => {
  await signIn(page)
  await openReader(page, EPUB_TITLE)
  const settled = await turnToMidChapter2(page)
  expect(settled).toMatch(/^\d+%$/)

  let frame = await visibleBookFrameStable(page)
  const frameX = async () => (await (await frame.frameElement()).boundingBox())?.x ?? Number.NaN
  const beforeX = await frameX()

  const swipe = async (points: [number, number][], pauses: number[]) => {
    await frame.evaluate(
      async ({ points: pts, pauses: delays }) => {
        const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
        const touchAt = (x: number, y: number) =>
          new Touch({
            identifier: 1,
            target: document.body,
            clientX: x,
            clientY: y,
            screenX: x,
            screenY: y,
          })
        const fire = (type: string, x: number, y: number) =>
          document.dispatchEvent(
            new TouchEvent(type, {
              bubbles: true,
              cancelable: true,
              touches: type === 'touchend' ? [] : [touchAt(x, y)],
              changedTouches: [touchAt(x, y)],
            }),
          )
        fire('touchstart', pts[0][0], pts[0][1])
        for (let index = 1; index < pts.length; index += 1) {
          await sleep(delays[index - 1])
          fire('touchmove', pts[index][0], pts[index][1])
        }
      },
      { points, pauses },
    )
  }

  const lift = async (x: number, y: number) => {
    await frame.evaluate(
      ({ x: liftX, y: liftY }) => {
        const touch = new Touch({
          identifier: 1,
          target: document.body,
          clientX: liftX,
          clientY: liftY,
          screenX: liftX,
          screenY: liftY,
        })
        document.dispatchEvent(
          new TouchEvent('touchend', {
            bubbles: true,
            cancelable: true,
            changedTouches: [touch],
          }),
        )
      },
      { x, y },
    )
  }

  /* a finger error: 18 px to the right over two slow moves. The page follows
   * the finger at once now — the deciding travel is repaid, not eaten —
   * but the lift is slow and the travel tiny, so the snap puts the page
   * back and the counter never moves */
  await swipe(
    [
      [500, 400],
      [509, 402],
      [518, 405],
    ],
    [60, 80],
  )

  expect(Math.abs((await frameX()) - beforeX)).toBeGreaterThan(8)
  await lift(518, 405)
  await page.waitForTimeout(500)
  await expect.poll(() => counterTextOf(page), { timeout: 8000 }).toBe(settled)

  /* a deliberate swipe on a thumb's natural arc: 160 px along the page and
   * 180 px across it. Cross-axis travel larger than along-axis used to lock
   * the gesture out entirely; dominance now needs a 1.5x margin */
  await swipe(
    [
      [640, 380],
      [560, 470],
      [480, 560],
    ],
    [120, 120],
  )
  await lift(480, 560)

  await expect.poll(() => counterTextOf(page), { timeout: 8000 }).not.toBe(settled)
  const afterDiagonal = await counterTextOf(page)
  frame = await visibleBookFrameStable(page)

  /* a slow, straight drag: 240 px at 0.15 px/ms, under the velocity floor,
   * so only the travel itself can turn the page — 15% of a page or more
   * counts as intent at any speed (ADR-0062) */
  await swipe(
    [
      [640, 400],
      [610, 402],
      [580, 404],
      [550, 406],
      [520, 408],
      [490, 410],
      [460, 412],
      [430, 414],
      [400, 416],
    ],
    [200, 200, 200, 200, 200, 200, 200, 200],
  )
  await lift(400, 416)

  await expect.poll(() => counterTextOf(page), { timeout: 8000 }).not.toBe(afterDiagonal)

  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

/**
 * The sensitive setting is the engine's upstream thresholds: the page starts
 * following the finger on the first move again. Seeded into the persisted
 * settings before the reader opens, which is also the wiring the attribute
 * on the renderer is applied from (ADR-0059).
 */
test('the sensitive page-swipe setting restores immediate page scrolling', async ({ page }) => {
  await signIn(page)
  await page.evaluate(() => {
    window.localStorage.setItem(
      'library-reader-settings',
      JSON.stringify({
        size: 100,
        lineHeight: 1.55,
        theme: 'paper',
        margins: 'normal',
        pageSwipe: 'sensitive',
      }),
    )
  })
  await openReader(page, EPUB_TITLE)

  const frame = await visibleBookFrameStable(page)
  const frameX = async () => (await (await frame.frameElement()).boundingBox())?.x ?? Number.NaN
  const beforeX = await frameX()

  await frame.evaluate(() => {
    const touchAt = (x: number, y: number) =>
      new Touch({
        identifier: 1,
        target: document.body,
        clientX: x,
        clientY: y,
        screenX: x,
        screenY: y,
      })
    document.dispatchEvent(
      new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        touches: [touchAt(500, 400)],
        changedTouches: [touchAt(500, 400)],
      }),
    )
    document.dispatchEvent(
      new TouchEvent('touchmove', {
        bubbles: true,
        cancelable: true,
        touches: [touchAt(518, 405)],
        changedTouches: [touchAt(518, 405)],
      }),
    )
  })

  /* measured with the finger still down: the lift's snap may turn the page
     and swap the section frame out from under a later measurement */
  expect(Math.abs((await frameX()) - beforeX)).toBeGreaterThan(8)

  await frame.evaluate(() => {
    const touch = new Touch({
      identifier: 1,
      target: document.body,
      clientX: 518,
      clientY: 405,
      screenX: 518,
      screenY: 405,
    })
    document.dispatchEvent(
      new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        changedTouches: [touch],
      }),
    )
  })
  await page.waitForTimeout(400)

  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

/**
 * A swipe's lift must settle with the page sliding, not teleporting: the
 * finger drags the page part of the way, and the rest of the travel to the
 * page boundary is animated (ADR-0063). Measured on the frame's position:
 * after the lift the frame's x must pass through intermediate values on
 * its way from where the finger left it to the settled page, in
 * single steps well below the whole remaining distance. A snap that jumps
 * straight to the boundary (the paginator's `animated` attribute unset)
 * passes through none of them. The second phase is the same slide in
 * reverse: a slow drag that does not commit snaps back onto its own page
 * by the same animated travel. The third is the section edge: the same
 * flick from a chapter's last page must complete into the next chapter's
 * first page (ADR-0063).
 */
test('a swipe settles onto the page with an animated slide, not a jump', async ({ page }) => {
  await signIn(page)
  await openReader(page, EPUB_TITLE)
  const settled = await turnToMidChapter2(page)
  expect(settled).toMatch(/^\d+%$/)

  /* let so the cross-section phase below can follow the frame across the
     section swap, which replaces the section's frame underfoot */
  let frame = await visibleBookFrameStable(page)
  const frameX = async () => (await (await frame.frameElement()).boundingBox())?.x ?? Number.NaN

  const drag = async (points: [number, number][], pauses: number[]) => {
    await frame.evaluate(
      async ({ points: pts, pauses: delays }) => {
        const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
        const touchAt = (x: number, y: number) =>
          new Touch({
            identifier: 1,
            target: document.body,
            clientX: x,
            clientY: y,
            screenX: x,
            screenY: y,
          })
        const fire = (type: string, x: number, y: number) =>
          document.dispatchEvent(
            new TouchEvent(type, {
              bubbles: true,
              cancelable: true,
              touches: type === 'touchend' ? [] : [touchAt(x, y)],
              changedTouches: [touchAt(x, y)],
            }),
          )
        fire('touchstart', pts[0][0], pts[0][1])
        for (let index = 1; index < pts.length; index += 1) {
          await sleep(delays[index - 1])
          fire('touchmove', pts[index][0], pts[index][1])
        }
      },
      { points, pauses },
    )
  }

  const lift = async (x: number, y: number) => {
    await frame.evaluate(
      ({ x: liftX, y: liftY }) => {
        const touch = new Touch({
          identifier: 1,
          target: document.body,
          clientX: liftX,
          clientY: liftY,
          screenX: liftX,
          screenY: liftY,
        })
        document.dispatchEvent(
          new TouchEvent('touchend', {
            bubbles: true,
            cancelable: true,
            changedTouches: [touch],
          }),
        )
      },
      { x, y },
    )
  }

  /* sampled from the lift onward: the slide has to be caught in flight */
  const collectSamples = async (windowMs: number) => {
    const samples: number[] = []
    const end = Date.now() + windowMs
    while (Date.now() < end) {
      samples.push(await frameX())
      await page.waitForTimeout(12)
    }
    return samples
  }

  const slide = (samples: number[], fromX: number, toX: number) => {
    const lo = Math.min(fromX, toX)
    const hi = Math.max(fromX, toX)
    const intermediates = new Set(
      samples.filter((x) => x > lo + 2 && x < hi - 2),
    )
    let maxStep = 0
    for (let index = 1; index < samples.length; index += 1) {
      maxStep = Math.max(maxStep, Math.abs(samples[index] - samples[index - 1]))
    }
    return { distance: hi - lo, intermediateCount: intermediates.size, maxStep }
  }

  /* a flick forward: 270 px of drag lifted at about 1 px/ms, which commits
     to exactly the next page with most of the travel still to go */
  const beforeX = await frameX()
  await drag(
    [
      [700, 400],
      [560, 404],
      [430, 408],
    ],
    [60, 130],
  )
  const dragEndX = await frameX()
  expect(beforeX - dragEndX).toBeGreaterThan(100)

  await lift(430, 408)
  const forwardSamples = await collectSamples(1200)
  await expect.poll(() => counterTextOf(page), { timeout: 8000 }).not.toBe(settled)
  const forward = slide(forwardSamples, dragEndX, await frameX())
  expect(forward.distance).toBeGreaterThan(200)
  expect(
    forward.intermediateCount,
    `forward slide samples: ${forwardSamples.map((x) => Math.round(x)).join(',')}`,
  ).toBeGreaterThanOrEqual(3)
  expect(forward.maxStep).toBeLessThan(forward.distance * 0.6)

  /* a slow drag backward that never commits: the page followed the finger
     out and must slide back onto the page it left, counter unchanged.
     120 px stays under ADR-0062's intent-by-travel (15% of this page:
     ~138 px), so the return is a position snap, not a committed turn */
  const backCounter = await counterTextOf(page)
  const backStartX = await frameX()
  await drag(
    [
      [430, 400],
      [490, 403],
      [550, 406],
    ],
    [220, 220],
  )
  const backDragEndX = await frameX()
  expect(backDragEndX - backStartX).toBeGreaterThan(100)

  await lift(550, 406)
  const backSamples = await collectSamples(1000)
  await expect.poll(() => counterTextOf(page), { timeout: 8000 }).toBe(backCounter)
  const back = slide(backSamples, backDragEndX, await frameX())
  expect(back.distance).toBeGreaterThan(100)
  expect(
    back.intermediateCount,
    `snap-back slide samples: ${backSamples.map((x) => Math.round(x)).join(',')}`,
  ).toBeGreaterThanOrEqual(3)
  expect(back.maxStep).toBeLessThan(back.distance * 0.6)

  /* the same flick at a section edge: from the last page of Chapter 1 the
     drag runs into the blank sentinel page, and the turn must complete
     into the first page of Chapter 2 — the counter the chapter itself
     lands on — with the new section on screen, not a blank page (ADR-0063) */
  const headingIs = async () => {
    const current = await visibleBookFrameStable(page).catch(() => null)
    if (!current) return ''
    return current.evaluate(() => document.querySelector('h1')?.textContent ?? '').catch(() => '')
  }
  await page.getByRole('button', { name: 'Table of contents' }).click()
  await page.getByRole('button', { name: 'Chapter 2' }).click()
  await expect.poll(headingIs, { timeout: 8000 }).toContain('Chapter 2')
  /* the heading alone cannot prove the landing landed: this phase starts
     mid-Chapter-2, so poll the counter off the value it already had */
  await expect.poll(() => counterTextOf(page), { timeout: 8000 }).not.toBe(backCounter)
  const chapter2Counter = await counterTextOf(page)

  /* back onto Chapter 1's last text page, by the toolbar's own turn */
  await page.getByRole('button', { name: 'Previous location' }).click()
  await expect.poll(headingIs, { timeout: 8000 }).toContain('Chapter 1')
  await expect.poll(() => counterTextOf(page), { timeout: 8000 }).not.toBe(chapter2Counter)

  frame = await visibleBookFrameStable(page)
  const edgeStartX = await frameX()
  await drag(
    [
      [700, 400],
      [560, 404],
      [430, 408],
    ],
    [60, 130],
  )
  /* the page followed the finger into the blank past the chapter's end */
  expect(edgeStartX - (await frameX())).toBeGreaterThan(100)
  await lift(430, 408)

  await expect.poll(headingIs, { timeout: 8000 }).toContain('Chapter 2')
  await expect.poll(() => counterTextOf(page), { timeout: 8000 }).toBe(chapter2Counter)

  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

test('a PDF opens in the fixed-layout renderer, turns pages and keeps a highlight', async ({
  page,
}) => {
  await signIn(page)

  await importBook(page, 'smoke-doc.pdf', buildReadablePdf({ title: PDF_TITLE, pages: 3 }))
  await openReader(page, PDF_TITLE)

  /* fixed layout counts pages, so the readout is `page / pages` from the start */
  await expect(counter(page)).toHaveText('1 / 3')
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(counter(page)).toHaveText('2 / 3')

  /* A bookmark is a page mark, not a range, but its answer used to deselect
   * and drop the palette like a highlight's: tapping the page mark and
   * selecting text at once lost the menu whenever the answer landed inside the
   * read's 10 ms wait (4 of 6 runs — ADR-0088). Hold the answer open, select
   * under it, then let it land: the menu has to survive the answer, not merely
   * the selection, and the answer is also what re-enables its buttons, so
   * waiting on them is waiting on the answer itself. */
  let releaseBookmark = () => {}
  const bookmarkHeld = new Promise<void>((resolve) => {
    releaseBookmark = resolve
  })
  await page.route('**/api/books/*/annotations', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await bookmarkHeld
    return route.continue()
  })

  /* a page bookmark still works: the base page CFI is what "go to" needs */
  await page.getByRole('button', { name: 'Bookmark page' }).click()
  await expect(page.getByRole('button', { name: 'Remove bookmark' })).toBeVisible()

  const bookmarkSaved = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && response.url().endsWith('/annotations'),
  )

  /* the PDF text layer is selectable, and the palette offers a highlight */
  await selectPageText(page)
  const palette = page.getByRole('toolbar', { name: 'Add annotation' })
  await expect(palette).toBeVisible()

  /* the bookmark is still being saved here: its answer is what re-enables the
   * palette's buttons, and the menu must still be over the text afterwards */
  await expect(palette.getByRole('button', { name: 'moss highlight' })).toBeDisabled()
  releaseBookmark()
  await bookmarkSaved
  await expect(palette.getByRole('button', { name: 'moss highlight' })).toBeEnabled()
  await expect(palette).toBeVisible()
  await page.unroute('**/api/books/*/annotations')

  /* A click in the book's own document is the dismissal that matters: the
   * palette is a portal in the app's document and the page is in the frame's,
   * so a listener on the app document never sees this click. The menu used to
   * stay over the page it was opened from until a page turn or Escape. */
  await pageFrame(page).click('body', { position: { x: 24, y: 24 } })
  await expect(palette).toHaveCount(0)

  /* selecting again after the dismissal still opens it */
  await selectPageText(page)
  await expect(palette).toBeVisible()

  /* the mouse path keeps the focus the touch path refuses: a settled drag
   * hands the menu its first button (the touch test asserts the opposite) */
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label')))
    .toBe('moss highlight')

  await palette.getByRole('button', { name: 'moss highlight' }).click()

  /* painted inside the page, not merely stored: the painter is the SVG the
     reader attached to the page document, and it is empty until a draw lands */
  await expect.poll(() => paintedRects(page)).toBeGreaterThan(0)

  /* the position and the annotation both come back from the server */
  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
  await page.reload()
  await openReader(page, PDF_TITLE)
  await expect(counter(page)).toHaveText('2 / 3')
  await expect.poll(() => paintedRects(page)).toBeGreaterThan(0)

  /* A zoom re-renders the page and rebuilds its text layer, so the ranges the
     painter held are dead: the reader must hand out a new painter and redraw.
     Marking the old one is the only way to tell "repainted" from "left alone". */
  await pageFrame(page).evaluate(() => {
    document.querySelector('body > svg')?.setAttribute('data-before-zoom', '')
  })
  await page.getByRole('button', { name: 'Larger page' }).click()
  await expect
    .poll(() =>
      pageFrame(page).evaluate(
        () => document.querySelectorAll('body > svg[data-before-zoom]').length,
      ),
    )
    .toBe(0)
  await expect.poll(() => paintedRects(page)).toBeGreaterThan(0)

  /* the drawer lists it, and deleting it cleans up both sides */
  await page.getByRole('button', { name: 'Annotations' }).click()
  const drawer = page.getByRole('dialog', { name: 'Annotations' })
  const card = drawer.getByRole('article').filter({ hasText: 'Highlight' })
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: 'Delete annotation' }).click()
  await page
    .getByRole('dialog', { name: 'Delete this annotation?' })
    .getByRole('button', { name: 'Delete annotation' })
    .click()
  await expect(card).toHaveCount(0)
  await page.getByRole('button', { name: 'Close panel' }).click()
  await expect.poll(() => paintedRects(page)).toBe(0)
})

/**
 * A pre-paginated EPUB opens in `foliate-fxl`, whose iframe is laid out at the
 * page's unscaled size and then CSS-scaled by the zoom (`fixed-layout.js`:
 * `transform: scale(zoom)`, origin `top left`), while a range rect inside the
 * frame stays in unscaled pixels. The palette used those pixels raw, so at
 * any zoom but 100% it sat a zoom factor away from the selection (ex-gap 7). This
 * imports its own book, so it depends on no predecessor; the expected anchor
 * is computed from the renderer's zoom attribute and the in-frame range rect,
 * not from the geometry the reader itself reads.
 */
test('a zoomed fixed-layout EPUB anchors the palette on the selection', async ({ page }) => {
  await signIn(page)
  await importBook(page, 'smoke-fixed.epub', buildFixedLayoutEpub({ title: FXL_TITLE }))
  await openReader(page, FXL_TITLE)

  /* fixed layout counts pages, and the fixture's passage is on the first one */
  await expect(counter(page)).toHaveText('1 / 2')
  await expect.poll(() => readerText(page)).toContain('A fixed-layout passage, page 1.')

  const palette = page.getByRole('toolbar', { name: 'Add annotation' })

  /* the zoom the reader's settings put on the renderer, and the renderer itself */
  const rendererZoom = () =>
    page.evaluate(() => {
      const view = document.querySelector('foliate-view') as unknown as {
        renderer?: HTMLElement
      } | null
      return {
        localName: view?.renderer?.localName ?? null,
        zoom: Number(view?.renderer?.getAttribute('zoom')),
      }
    })
  await expect.poll(async () => (await rendererZoom()).localName).toBe('foliate-fxl')

  /* the frame's own scale, three ways: bounding box over layout size, and the
   * computed transform's first matrix component (ADR-0058) */
  const frameScale = () =>
    pageFrame(page).evaluate(() => {
      const frame = window.frameElement as HTMLElement
      const rect = frame.getBoundingClientRect()
      const transform = getComputedStyle(frame).transform.match(/matrix\(([^,]+)/)?.[1]
      return {
        scaleX: rect.width / frame.offsetWidth,
        scaleY: rect.height / frame.offsetHeight,
        transformScale: transform === undefined ? Number.NaN : Number(transform),
      }
    })

  /* the mapped selection centre and edges: frame origin plus the in-frame
   * range rect scaled by the renderer's zoom */
  const mappedSelection = async (scale: number) =>
    pageFrame(page).evaluate((zoomScale) => {
      const selection = document.getSelection()
      if (!selection || selection.rangeCount === 0) throw new Error('no selection to map')
      const rect = selection.getRangeAt(0).getBoundingClientRect()
      const frameRect = (window.frameElement as HTMLElement).getBoundingClientRect()
      return {
        centreX: frameRect.left + (rect.left + rect.width / 2) * zoomScale,
        top: frameRect.top + rect.top * zoomScale,
        bottom: frameRect.top + rect.bottom * zoomScale,
      }
    }, scale)

  const selectPassage = async () => {
    const frame = await visibleBookFrame(page)
    await frame.evaluate(() => {
      const text = document.querySelector('p')?.firstChild
      if (!text?.textContent) throw new Error('the fixed passage has no text')
      const range = document.createRange()
      range.setStart(text, 0)
      range.setEnd(text, Math.min(24, text.textContent.length))
      const selection = document.getSelection()!
      selection.removeAllRanges()
      selection.addRange(range)
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    })
  }

  /* the fixed-layout zoom path: the Reading settings slider (End is its
   * maximum, Home its minimum) */
  const setZoom = async (key: 'End' | 'Home', percent: number) => {
    await page.getByRole('button', { name: 'Reading settings' }).click()
    const slider = page.getByLabel('Zoom', { exact: true })
    await slider.focus()
    await page.keyboard.press(key)
    await expect(slider).toHaveAttribute('aria-valuetext', `${percent}%`)
    await page.getByRole('button', { name: 'Done' }).click()
    await expect.poll(async () => (await rendererZoom()).zoom).toBe(percent / 100)
    await expect
      .poll(async () => Math.abs((await frameScale()).scaleX - percent / 100))
      .toBeLessThanOrEqual(0.01)
  }

  for (const [key, percent] of [
    ['End', 200],
    ['Home', 50],
  ] as const) {
    await setZoom(key, percent)

    /* the geometry the mapping assumes really is the renderer's zoom */
    const geometry = await frameScale()
    expect(Math.abs(geometry.scaleY - percent / 100)).toBeLessThanOrEqual(0.01)
    expect(Math.abs(geometry.transformScale - percent / 100)).toBeLessThanOrEqual(0.01)

    await selectPassage()
    await expect(palette).toBeVisible()

    /* anchored on the selection: centred on its mapped centre horizontally,
     * and flush against its mapped bottom (or, flipped, its top) vertically */
    const mapped = await mappedSelection(percent / 100)
    const box = await palette.boundingBox()
    expect(box).not.toBeNull()
    expect(Math.abs(box!.x + box!.width / 2 - mapped.centreX)).toBeLessThanOrEqual(4)
    const below = Math.abs(box!.y - (mapped.bottom + 8))
    const above = Math.abs(box!.y + box!.height - (mapped.top - 8))
    expect(Math.min(below, above)).toBeLessThanOrEqual(4)
  }

  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

/** The genre set the server holds for one book, read straight from the catalogue. */
async function storedGenres(page: Page, title: string): Promise<string[]> {
  const response = await page.request.get('/api/books')
  expect(response.ok()).toBe(true)
  const body = (await response.json()) as {
    books: Array<{ title: string; genres: string[] }>
  }
  return body.books.find((book) => book.title === title)?.genres ?? []
}

/**
 * The edit dialog sends genres only when the owner touched them. The list is a
 * replacement, and a copy of the catalogue saved before genres existed has no
 * field at all, so sending what such a copy knows would delete the server's set
 * (ADR-0038).
 */
test('editing a book whose genres the client never saw keeps the server set', async ({ page }) => {
  await signIn(page)
  expect(await storedGenres(page, EPUB_TITLE)).toEqual(['fiction'])

  /* an older shell answered without genres: open the shelf the way it did.
     The shelf's request is the one this test rewrites; the rail is a separate
     query and carries no genres (ADR-0039). */
  const shelfRequest = (url: URL) =>
    url.pathname === '/api/books' && url.searchParams.get('sort') !== 'reading'
  await page.route(shelfRequest, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const response = await route.fetch()
    const body = (await response.json()) as { books: Array<Record<string, unknown>> }
    for (const book of body.books) delete book.genres
    await route.fulfill({ response, json: body })
  })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()

  /* the drawer reads the gap as a genre gap, and the review word stays its own */
  await shelf(page, 'All books').getByRole('button', { name: `Open ${EPUB_TITLE}` }).click()
  await expect(page.getByText('No genre yet.')).toBeVisible()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()

  /* nothing typed and nothing picked: the patch must not name genres at all */
  await page
    .getByRole('dialog', { name: 'Edit details' })
    .getByRole('button', { name: 'Save changes' })
    .click()
  await expect(page.getByRole('dialog', { name: 'Edit details' })).toHaveCount(0)
  expect(await storedGenres(page, EPUB_TITLE)).toEqual(['fiction'])

  /* the screen is the live catalogue again for the specs that follow */
  await page.unroute(shelfRequest)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

/**
 * The point of the change: pdf.js asks for the windows it needs, so the first
 * page paints with most of the file still on the server. Every byte here is
 * observed — statuses, `Content-Range` and sizes — not inferred from timing.
 */
test('a PDF is opened by ranges, not by downloading it whole', async ({ page }) => {
  await signIn(page)

  const bytes = buildReadablePdf({
    title: PADDED_PDF_TITLE,
    pages: 3,
    padding: PADDED_PDF_PADDING,
  })
  await importBook(page, 'padded-doc.pdf', bytes)

  /* the import paints page one before any reader touches it (ADR-0045), so the
     windows counted below are the reader's and not the cover's */
  await expect(
    shelf(page, 'All books')
      .getByRole('button', { name: `Open ${PADDED_PDF_TITLE}` })
      .locator('img'),
  ).toHaveAttribute('src', /\/cover\?v=1$/)

  type Answer = { status: number; range: string | null; length: number }
  const answers: Answer[] = []
  page.on('response', (response) => {
    if (!new URL(response.url()).pathname.endsWith('/file')) return
    const headers = response.headers()
    answers.push({
      status: response.status(),
      range: headers['content-range'] ?? null,
      length: Number(headers['content-length'] ?? 0),
    })
  })

  await openReader(page, PADDED_PDF_TITLE)
  await expect(counter(page)).toHaveText('1 / 3')

  /* more than one window, every answer a slice with a known total */
  await expect.poll(() => answers.length).toBeGreaterThan(1)
  expect(answers.every((answer) => answer.status === 206)).toBe(true)
  expect(answers.every((answer) => answer.range?.startsWith('bytes '))).toBe(true)

  const fetched = () => answers.reduce((sum, answer) => sum + answer.length, 0)
  /* the page is up and most of the 4 MB was never asked for */
  expect(fetched()).toBeLessThan(bytes.length / 2)

  /* the next page is another window, not an excuse to fetch the rest */
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(counter(page)).toHaveText('2 / 3')
  expect(fetched()).toBeLessThan(bytes.length)
})

/**
 * A close during the open must stop the engine asking: the reader's
 * `AbortController` is the only thing that cancels a range request, because
 * foliate's transport never aborts on its own.
 */
test('closing a slow PDF open stops the range requests', async ({ page }) => {
  await signIn(page)

  const asked: string[] = []
  const aborted: string[] = []

  page.on('requestfailed', (request) => {
    if (!new URL(request.url()).pathname.endsWith('/file')) return
    aborted.push(request.failure()?.errorText ?? 'failed')
  })

  /* held open on purpose: the reader stays on the opening phase until closed */
  await page.route('**/api/books/*/file', async (route) => {
    asked.push(route.request().headers()['range'] ?? 'no-range')
  })

  await shelf(page, 'All books')
    .getByRole('button', { name: `Open ${PADDED_PDF_TITLE}` })
    .click()
  await page.getByRole('button', { name: 'Read' }).click()
  await expect.poll(() => asked.length).toBeGreaterThan(0)

  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()

  const settled = asked.length
  await page.waitForTimeout(1000)
  expect(asked.length).toBe(settled)
  expect(aborted.length).toBeGreaterThan(0)

  await page.unroute('**/api/books/*/file')
})

test('Escape leaves the reader, an open drawer keeps it', async ({ page }) => {
  await signIn(page)
  await openReader(page, EPUB_TITLE)

  await page.getByRole('button', { name: 'Table of contents' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Chapter 2' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Close reader' })).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

/** What the catalogue route says the server holds for one book. */
async function storedProgress(page: Page, title: string): Promise<number | null> {
  const response = await page.request.get('/api/books')
  expect(response.ok()).toBe(true)
  const body = (await response.json()) as {
    books: Array<{ title: string; progress: number | null }>
  }
  return body.books.find((book) => book.title === title)?.progress ?? null
}

/** The annotations the server holds for one book, read the way the client does. */
async function storedAnnotations(page: Page, title: string) {
  const books = await page.request.get('/api/books')
  expect(books.ok()).toBe(true)
  const catalogue = (await books.json()) as { books: Array<{ id: number; title: string }> }
  const book = catalogue.books.find((candidate) => candidate.title === title)
  if (!book) throw new Error(`the catalogue has no book titled ${title}`)

  const response = await page.request.get(`/api/books/${book.id}/annotations`)
  expect(response.ok()).toBe(true)
  return (
    (await response.json()) as {
      annotations: Array<{ id: string; bookId: number; kind: string; excerpt: string | null }>
    }
  ).annotations
}

/**
 * Online, the round trip the reader promises: a page turn and a highlight
 * made in the reader are the server's rows after a reload, under the id the
 * client minted.
 */
test('a page turn and a highlight are stored on the server', async ({ page }) => {
  await signIn(page)
  await openReader(page, EPUB_TITLE)

  const before = await storedAnnotations(page, EPUB_TITLE)
  const initial = await counter(page).innerText()

  await page.getByRole('button', { name: 'Next location' }).click()
  await expect(counter(page)).not.toHaveText(initial)
  const shown = Number((await counter(page).innerText()).replace('%', ''))

  await selectBookText(page)
  await page
    .getByRole('toolbar', { name: 'Add annotation' })
    .getByRole('button', { name: 'moss highlight' })
    .click()
  await expect
    .poll(async () => (await storedAnnotations(page, EPUB_TITLE)).length)
    .toBe(before.length + 1)
  /* the position the reader showed is the one the server now holds */
  await expect
    .poll(async () => {
      const stored = await storedProgress(page, EPUB_TITLE)
      return stored === null ? null : Math.round(stored * 100)
    })
    .toBe(shown)

  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
  await page.reload()
  await openReader(page, EPUB_TITLE)
  await expect.poll(() => counter(page).innerText()).toBe(`${shown}%`)

  await page.getByRole('button', { name: 'Annotations' }).click()
  const panel = page.getByRole('dialog', { name: 'Annotations' })
  const added = (await storedAnnotations(page, EPUB_TITLE)).filter(
    (annotation) => !before.some((prior) => prior.id === annotation.id),
  )
  expect(added).toHaveLength(1)
  const card = panel.getByRole('article').filter({ hasText: added[0].excerpt! })
  await expect(card).toBeVisible()
  await expect(card.getByText('Not synced')).toHaveCount(0)

  /* leave the book as it was found: later specs count its annotations */
  await card.getByRole('button', { name: 'Delete annotation' }).click()
  await page
    .getByRole('dialog', { name: 'Delete this annotation?' })
    .getByRole('button', { name: 'Delete annotation' })
    .click()
  await expect
    .poll(async () => (await storedAnnotations(page, EPUB_TITLE)).length)
    .toBe(before.length)
  await page.getByRole('button', { name: 'Close panel' }).click()
  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

/**
 * The library refuses a write whose capture it already has a newer one for, and
 * the reader used to drop that answer: the readout kept advancing while the
 * shelf kept the other device's page. A stored capture ahead of this clock can
 * never be beaten, so the reader says so once instead of reading into nowhere
 * (ADR-0081).
 */
test('a refused position is reported instead of read into nowhere', async ({ page }) => {
  await signIn(page)
  await openReader(page, EPUB_TITLE)

  let refusedWrites = 0
  await page.route('**/api/books/*/progress', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    refusedWrites += 1
    const sent = route.request().postDataJSON() as {
      cfi: string
      fraction: number
      section: number
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        applied: false,
        progress: {
          bookId: 0,
          cfi: sent.cfi,
          fraction: sent.fraction,
          section: sent.section,
          updatedAt: Date.now(),
          /* the shape a phone whose clock is a month fast is clamped to */
          capturedAt: Date.now() + 86_400_000,
        },
      }),
    })
  })

  const refused = page.getByRole('alert').filter({ hasText: 'clock is behind the library' })

  const first = await counter(page).innerText()
  await page.getByRole('button', { name: 'Next location' }).click()
  await expect(counter(page)).not.toHaveText(first)
  await expect(refused).toBeVisible()

  /* once per session, not once per refused turn: the notice goes away and a
     second refusal does not bring it back */
  await page.getByRole('button', { name: 'Dismiss notification' }).click()
  await expect(refused).toHaveCount(0)

  const second = await counter(page).innerText()
  await page.getByRole('button', { name: 'Next location' }).click()
  await expect(counter(page)).not.toHaveText(second)
  await expect.poll(() => refusedWrites).toBe(2)
  await expect(refused).toHaveCount(0)

  await page.unroute('**/api/books/*/progress')
  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

/**
 * A `401` on a write is the session ending mid-page, not a reason to unmount
 * the reader: the page, the pending position and the note dialog are exactly
 * what re-authenticating is supposed to save (ADR-0081).
 */
test('an expired session asks for the password over the open book', async ({ page }) => {
  await signIn(page)
  await openReader(page, EPUB_TITLE)

  let refused = false
  await page.route('**/api/books/*/progress', async (route) => {
    if (route.request().method() !== 'PUT' || refused) return route.continue()
    refused = true
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: '{"error":"unauthorized"}',
    })
  })

  const first = await counter(page).innerText()
  await page.getByRole('button', { name: 'Next location' }).click()
  await expect(counter(page)).not.toHaveText(first)

  const prompt = page.getByRole('dialog', { name: 'Sign in again' })
  await expect(prompt).toBeVisible()
  /* the reader is behind the prompt, still on the page it turned to */
  const shown = Number((await counter(page).innerText()).replace('%', ''))

  await prompt.getByLabel('Username', { exact: true }).fill(smoke.user)
  await prompt.getByLabel('Password', { exact: true }).fill(smoke.password)
  await prompt.getByRole('button', { name: 'Sign in' }).click()
  await expect(prompt).toHaveCount(0)

  /* the position the refused write was carrying went out again */
  await expect
    .poll(async () => {
      const stored = await storedProgress(page, EPUB_TITLE)
      return stored === null ? null : Math.round(stored * 100)
    })
    .toBe(shown)

  await page.unroute('**/api/books/*/progress')
  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

/**
 * The other half of the same loss: the note in the dialog. A `401` on its save
 * used to unmount the reader and take the typed text with it; the dialog waits
 * behind the prompt now, and the same press lands once the session is back.
 */
test('a note typed while the session expired keeps its text', async ({ page }) => {
  await signIn(page)
  await openReader(page, EPUB_TITLE)

  const before = await storedAnnotations(page, EPUB_TITLE)
  const typed = 'A sentence I do not want to type twice.'

  await page.route('**/api/books/*/annotations', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: '{"error":"unauthorized"}',
    })
  })

  await selectBookText(page)
  await page
    .getByRole('toolbar', { name: 'Add annotation' })
    .getByRole('button', { name: 'Note' })
    .click()

  const dialog = page.getByRole('dialog', { name: 'Add a note' })
  await dialog.getByLabel('Note').fill(typed)
  await dialog.getByRole('button', { name: 'Save note' }).click()

  const prompt = page.getByRole('dialog', { name: 'Sign in again' })
  await expect(prompt).toBeVisible()
  await prompt.getByLabel('Username', { exact: true }).fill(smoke.user)
  await prompt.getByLabel('Password', { exact: true }).fill(smoke.password)
  await prompt.getByRole('button', { name: 'Sign in' }).click()
  await expect(prompt).toHaveCount(0)

  /* the dialog came back with the text still in it */
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('Note')).toHaveValue(typed)

  await page.unroute('**/api/books/*/annotations')
  await dialog.getByRole('button', { name: 'Save note' }).click()
  await expect(dialog).toHaveCount(0)

  const added = (await storedAnnotations(page, EPUB_TITLE)).filter(
    (annotation) => !before.some((prior) => prior.id === annotation.id),
  )
  expect(added).toHaveLength(1)

  /* leave the book as it was found */
  const removed = await page.request.delete(
    `/api/books/${added[0].bookId}/annotations/${added[0].id}`,
  )
  expect(removed.ok()).toBe(true)

  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

/**
 * A create deleted before its own answer arrives is compensated with a DELETE.
 * That DELETE used to be fire-and-forget: when it failed the row stayed live on
 * the server and came back on the next open, unannounced (ADR-0081).
 */
test('a failed compensating delete puts the annotation back', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page)
  await openReader(page, EPUB_TITLE)

  const before = await storedAnnotations(page, EPUB_TITLE)
  const excerpt = 'A library is a slow'

  let releaseCreate: () => void = () => {}
  let markHeld: () => void = () => {}
  const createHeld = new Promise<void>((resolve) => {
    markHeld = resolve
  })
  let createLanded = false

  await page.route('**/api/books/*/annotations/*', async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue()
    /* the delete sent before the create landed is the server's own 404; the
     * compensating one, after it, is the failure this test is about */
    if (!createLanded) return route.continue()
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: '{"error":"server_error"}',
    })
  })

  await page.route('**/api/books/*/annotations', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    /* held until the owner has deleted the row the POST is about */
    await new Promise<void>((resolve) => {
      releaseCreate = resolve
      markHeld()
    })
    createLanded = true
    await route.continue()
  })

  await selectBookText(page)
  await page
    .getByRole('toolbar', { name: 'Add annotation' })
    .getByRole('button', { name: 'moss highlight' })
    .click()
  await createHeld

  await page.getByRole('button', { name: 'Annotations' }).click()
  const panel = page.getByRole('dialog', { name: 'Annotations' })
  const card = panel.getByRole('article').filter({ hasText: excerpt })
  await expect(card).toBeVisible()

  await card.getByRole('button', { name: 'Delete annotation' }).click()
  await page
    .getByRole('dialog', { name: 'Delete this annotation?' })
    .getByRole('button', { name: 'Delete annotation' })
    .click()
  await expect(card).toHaveCount(0)

  /* now the create lands, and the compensating delete is refused */
  releaseCreate()
  await expect(card).toBeVisible()
  await expect(
    page.getByRole('alert').filter({ hasText: 'removal did not reach the library' }),
  ).toBeVisible()
  await expect
    .poll(async () => (await storedAnnotations(page, EPUB_TITLE)).length)
    .toBe(before.length + 1)

  /* leave the book as it was found: the row is real, so remove it for real */
  await page.unroute('**/api/books/*/annotations/*')
  await page.unroute('**/api/books/*/annotations')
  await card.getByRole('button', { name: 'Delete annotation' }).click()
  await page
    .getByRole('dialog', { name: 'Delete this annotation?' })
    .getByRole('button', { name: 'Delete annotation' })
    .click()
  await expect
    .poll(async () => (await storedAnnotations(page, EPUB_TITLE)).length)
    .toBe(before.length)

  await page.getByRole('button', { name: 'Close panel' }).click()
  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

/**
 * The page a write has to carry, measured on the chapter instead of the book
 * (ADR-0089). `fraction` is foliate's whole-book measure, and by chapter 19 of a
 * real book the whole-book total alone cannot recover a page: a resume that only
 * had that number landed at the top of the chapter the owner was reading.
 *
 * The numbers are what tell the two apart here: the third chapter of the
 * fixture starts two thirds into the book, so one page into it is a large
 * whole-book fraction and a small one inside the chapter.
 */
test('the position the web writes carries the place inside its chapter', async ({ page }) => {
  const title = `Smoke Chapter Fraction ${randomUUID()}`

  await signIn(page)
  await importBook(page, 'smoke-chapter-fraction.epub', buildReadableEpub({ title }))

  const catalogue = (await (await page.request.get('/api/books')).json()) as {
    books: Array<{ id: number; title: string }>
  }
  const book = catalogue.books.find((candidate) => candidate.title === title)
  expect(book).toBeTruthy()

  const writes: Array<{
    fraction: number
    section: number
    chapterFraction?: number
  }> = []
  await page.route('**/api/books/*/progress', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    writes.push(route.request().postDataJSON())
    return route.continue()
  })

  await openReader(page, title)
  await page.getByRole('button', { name: 'Table of contents' }).click()
  await page.getByRole('button', { name: 'Chapter 3' }).click()
  await expect
    .poll(async () => {
      const frame = await visibleBookFrame(page).catch(() => null)
      return frame ? await frame.locator('h1').innerText().catch(() => '') : ''
    })
    .toBe('Chapter 3')

  await page.getByRole('button', { name: 'Next location' }).click()

  /* the turned page, not the resume's own landing: the reader may also write the
   * place it opened on, which is the chapter's first page and has no fraction to
   * separate from zero */
  await expect
    .poll(() => writes.filter((write) => (write.chapterFraction ?? 0) > 0).length)
    .toBeGreaterThan(0)
  const turned = writes.filter((write) => (write.chapterFraction ?? 0) > 0).at(-1)

  /* one page into the third chapter: the whole-book number barely moves, and
   * the chapter's own fraction is what the phone needs to land here. Chapter
   * three starts two thirds of the way into this book, so a number below that is
   * a place in the chapter and not a copy of the whole-book one */
  expect(turned?.section).toBe(2)
  expect(turned?.fraction).toBeGreaterThan(0.6)
  expect(turned?.chapterFraction ?? -1).toBeGreaterThan(0)
  expect(turned?.chapterFraction ?? 2).toBeLessThan(turned?.fraction ?? 0)

  /* every write is a fraction of a chapter, and every one is inside it */
  for (const write of writes) {
    expect(typeof write.chapterFraction).toBe('number')
    expect(write.chapterFraction ?? -1).toBeGreaterThanOrEqual(0)
    expect(write.chapterFraction ?? 2).toBeLessThanOrEqual(1)
  }

  /* and the row the library stores carries it back */
  const stored = (await (
    await page.request.get(`/api/books/${book!.id}/progress`)
  ).json()) as { progress: { chapterFraction?: number } | null }
  await expect.poll(() => typeof stored.progress?.chapterFraction).toBe('number')

  await page.unroute('**/api/books/*/progress')
  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

const NEIGHBOUR_TITLE = 'Smoke History'

/**
 * The loop the owner actually walks: the importer derives a genre from the
 * file's subjects, the owner adds one by hand, and the shelf's genre row is
 * built from the books that carry one. A genre the dialog only remembered
 * would fail the reload; a chip wired to nothing would fail the narrowing.
 */
test('a genre picked by hand survives a reload and narrows the shelf', async ({ page }) => {
  await signIn(page)

  /* a second book, so "narrowed" is one book and not an empty shelf. Its own
     subjects say History, so nothing but the pick can carry Fantasy */
  await importBook(
    page,
    'smoke-history.epub',
    buildReadableEpub({ title: NEIGHBOUR_TITLE, subjects: ['History'] }),
  )
  await expect(
    shelf(page, 'All books').getByRole('button', { name: `Open ${NEIGHBOUR_TITLE}` }),
  ).toBeVisible()

  await shelf(page, 'All books').getByRole('button', { name: `Open ${EPUB_TITLE}` }).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: 'Edit details' })

  /* the file's subject arrived as a genre and stays one: the pick is added to
     the set, not swapped in for it */
  /* exact, or "Fiction" also matches Nonfiction, Science Fiction and Historical
     Fiction: the labels contain the word */
  await expect(dialog.getByRole('checkbox', { name: 'Fiction', exact: true })).toBeChecked()

  /* The checkbox input is visually hidden behind its label, so a pointer click
     hits the label and the hit check refuses it. The keyboard is the path the
     control is built for, and it is the same `change` React listens to. */
  const picked = dialog.getByRole('checkbox', { name: 'Fantasy', exact: true })
  await picked.press('Space')
  await expect(picked).toBeChecked()
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await expect(dialog).toHaveCount(0)

  /* the drawer reads the row the PATCH answered with, not the dialog's state */
  await expect(
    page.getByRole('dialog', { name: EPUB_TITLE }).getByText('Fantasy', { exact: true }),
  ).toBeVisible()

  /* a reload throws away every copy the client held: what is left came from SQLite */
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
  await shelf(page, 'All books').getByRole('button', { name: `Open ${EPUB_TITLE}` }).click()
  await expect(
    page.getByRole('dialog', { name: EPUB_TITLE }).getByText('Fantasy', { exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Close panel' }).click()

  /* the chip row is the shelf's own set, so Fantasy is there because one book
     now carries it, and pressing it leaves that one book on the shelf */
  const genres = page.getByRole('group', { name: 'Filter by genre' })
  const chip = genres.getByRole('button', { name: 'Fantasy' })
  await chip.click()
  await expect(chip).toHaveAttribute('aria-pressed', 'true')

  const books = shelf(page, 'All books')
  await expect(books.getByRole('button', { name: `Open ${EPUB_TITLE}` })).toBeVisible()
  await expect(books.getByRole('button', { name: `Open ${NEIGHBOUR_TITLE}` })).toHaveCount(0)
  await expect(books.getByRole('button', { name: /^Open / })).toHaveCount(1)
})

/**
 * The owner's own jacket. Choosing an image applies it at once (the dialog's
 * Save is for metadata), the shelf and the drawer take the rendering the answer
 * carried, and removing it puts the file's cover back. The version in the URL is
 * what makes a replacement visible instead of a cache hit (ADR-0044).
 */
test('the owner can replace a cover and put the imported jacket back', async ({ page }) => {
  const title = 'Jacketed Book'
  await signIn(page)
  await importBook(page, 'jacketed.epub', buildReadableEpub({ title }))

  const card = shelf(page, 'All books').getByRole('button', { name: `Open ${title}` })
  await expect(card.locator('img')).toHaveAttribute('src', /\/cover\?v=0$/)

  await card.click()
  const drawer = page.getByRole('dialog', { name: title })
  await expect(drawer.locator('img')).toHaveAttribute('src', /\/cover\?v=0$/)

  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit details' })

  /* the dialog's write is conditional on the jacket it is drawing: a jacket that
     moved while the dialog was open is refused, not silently displaced (ADR-0080) */
  const write = page.waitForRequest(
    (request) =>
      request.method() === 'PUT' && /\/api\/books\/\d+\/cover(\?|$)/.test(request.url()),
  )
  await dialog.getByLabel('Choose a cover image').setInputFiles({
    name: 'own-cover.gif',
    mimeType: 'image/gif',
    buffer: TINY_GIF,
  })
  expect(new URL((await write).url()).searchParams.get('coverVersion')).toBe('0')

  /* the preview is the picked file; the shelf behind it is already the new version */
  await expect(dialog.locator('img')).toHaveAttribute('src', /^blob:/)
  await expect(card.locator('img')).toHaveAttribute('src', /\/cover\?v=1$/)
  await expect(drawer.locator('img')).toHaveAttribute('src', /\/cover\?v=1$/)

  await dialog.getByRole('button', { name: 'Remove image' }).click()

  /* the file's own cover, not the generated jacket: the imported image was
     never touched, only covered up */
  await expect(dialog.locator('img')).toHaveAttribute('src', /\/cover\?v=2$/)
  await expect(card.locator('img')).toHaveAttribute('src', /\/cover\?v=2$/)
  await expect(dialog.getByRole('button', { name: 'Remove image' })).toHaveCount(0)

  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)

  /* a reload throws away every copy the client held: the version came from SQLite */
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
  await expect(
    shelf(page, 'All books').getByRole('button', { name: `Open ${title}` }).locator('img'),
  ).toHaveAttribute('src', /\/cover\?v=2$/)
})

/**
 * A PDF carries no jacket: page one *is* the cover, and until now it could only
 * be seen by opening the book. The renderer is the vendored pdf.js, the picture
 * travels the route ADR-0044 already ships, and the shelf ends up drawing a
 * JPEG where the generated jacket used to be (ADR-0045).
 */
test('a PDF gets its cover from page one', async ({ page }) => {
  const title = 'Painted PDF'
  await signIn(page)

  /* registered before the import: the paint starts as soon as the shelf takes the
     book. It names the version the import answered with, which is what refuses a
     slot the owner fills while page one renders (ADR-0080) */
  const paint = page.waitForRequest(
    (request) =>
      request.method() === 'PUT' && /\/api\/books\/\d+\/cover(\?|$)/.test(request.url()),
  )

  await importBook(page, 'painted.pdf', buildReadablePdf({ title }))

  expect(new URL((await paint).url()).searchParams.get('coverVersion')).toBe('0')

  const card = shelf(page, 'All books').getByRole('button', { name: `Open ${title}` })

  /* nothing was in the file to fall back to, so the first image this book ever
     has is the painted page */
  await expect(card.locator('img')).toHaveAttribute('src', /\/cover\?v=1$/)

  /* and it is a real picture the server sniffed, not an empty box */
  const painted = await card.locator('img').getAttribute('src')
  const answer = await page.request.get(painted ?? '')
  expect(answer.status()).toBe(200)
  expect(answer.headers()['content-type']).toBe('image/jpeg')
  expect((await answer.body()).length).toBeGreaterThan(2048)

  /* the dialog paints it on demand too: a PDF shelved before this existed has
     no other way back to its own picture */
  await card.click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit details' })
  await dialog.getByRole('button', { name: 'Remove image' }).click()

  /* there is no file cover underneath a PDF, so the drawn jacket is what is left */
  await expect(card.locator('img')).toHaveCount(0)

  await dialog.getByRole('button', { name: 'Use page 1' }).click()
  await expect(dialog.locator('img')).toHaveAttribute('src', /^blob:/)
  await expect(card.locator('img')).toHaveAttribute('src', /\/cover\?v=3$/)
})

/** The stem of this test's book title: every attempt brings its own suffix. */
const MERGE_TITLE = 'Smoke Merge'

/**
 * The client half of ADR-0040, which the server suite cannot see. Two
 * browsers on one book, both online: each turns a page and makes a
 * highlight, and B captures later, so B's position is the one the guard
 * keeps. Both readers then read that position and the same two annotations
 * back from the library.
 */
test('two devices converge on one position and one set', async ({ page, browser }) => {
  test.setTimeout(240_000)
  const otherContext = await browser.newContext({
    baseURL: webOrigin,
    viewport: { width: 1280, height: 800 },
  })
  const other = await otherContext.newPage()

  try {
    /* A book of this test's own, so the merge has a set that starts empty —
     * and a title of this attempt's own, because a retry runs against the
     * library the first attempt filled. */
    const title = `${MERGE_TITLE} ${randomUUID()}`
    await signIn(page)
    await importBook(page, 'smoke-merge.epub', buildReadableEpub({ title }))

    /* the ids the book already holds, so the result lands as a delta rather
       than as a total */
    const before = await storedAnnotations(page, title)
    const beforeIds = new Set(before.map((entry) => entry.id))
    await signIn(other)

    /**
     * A reader restored from a saved CFI paints once the engine lands, and a
     * turn pressed before that is either dropped or mistaken for the restore.
     * Wait for the readout to stop moving first, then turn for real.
     */
    async function settle(device: Page) {
      let previous = ''
      await expect
        .poll(
          async () => {
            const now = await counter(device).innerText()
            const stable = now === previous && now !== ''
            previous = now
            return stable
          },
          { timeout: 15_000, intervals: [400] },
        )
        .toBe(true)
    }

    async function turnPage(device: Page) {
      await settle(device)
      const beforeCounter = await counter(device).innerText()
      /* the readout is the confirmation the turn landed: the paginator
         drops a command that arrives while it is still locked for the
         previous one */
      await expect
        .poll(
          async () => {
            if ((await counter(device).innerText()) !== beforeCounter) return 'turned'
            await device.getByRole('button', { name: 'Next location' }).press('Enter')
            return 'waiting'
          },
          { timeout: 20_000, intervals: [500] },
        )
        .toBe('turned')
      /* the page is laid out, the slide is not: select text on the page that
         arrived, not on the one leaving */
      await device.waitForTimeout(400)
    }

    async function highlight(device: Page) {
      await selectBookText(device)
      await device
        .getByRole('toolbar', { name: 'Add annotation' })
        .getByRole('button', { name: 'moss highlight' })
        .click()
    }

    const addedIds = async (device: Page) =>
      (await storedAnnotations(device, title)).filter((entry) => !beforeIds.has(entry.id))

    /* A first: a page turn and a highlight in chapter 1. Its position write
       lands before B moves, so B's later capture is the one that wins. */
    await openReader(page, title)
    await turnPage(page)
    const shownA = Number((await counter(page).innerText()).replace('%', ''))
    await expect
      .poll(async () => {
        const stored = await storedProgress(page, title)
        return stored === null ? null : Math.round(stored * 100)
      })
      .toBe(shownA)
    await highlight(page)
    await expect.poll(async () => (await addedIds(page)).length).toBe(1)
    const [entryA] = await addedIds(page)
    await page.getByRole('button', { name: 'Close reader' }).click()
    await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()

    /* B resumes at A's position, turns further, and highlights in another
       chapter, so the two highlights are told apart by their text */
    await openReader(other, title)
    /* The restore lands where the saved range starts, which is a page before
       the fraction A's readout showed — a CFI range resumes at its start, not
       at its end. So this half proves convergence at the end, not an exact
       match on open; the write B makes here is the one the guard must keep. */
    await turnPage(other)
    /* and in another chapter, so the two highlights are told apart by their
       text: both devices' page turns happen inside chapter 1 */
    await other.getByRole('button', { name: 'Table of contents' }).click()
    await other.getByRole('button', { name: 'Chapter 3' }).click()
    await expect(other.getByRole('button', { name: 'Chapter 3' })).toHaveCount(0)
    await expect.poll(() => readerText(other)).toContain('Chapter 3')
    await highlight(other)
    const shownB = Number((await counter(other).innerText()).replace('%', ''))
    expect(shownB).not.toBe(shownA)
    await expect.poll(async () => (await addedIds(other)).length).toBe(2)
    const entryB = (await addedIds(other)).find((entry) => entry.id !== entryA.id)
    expect(entryB).toBeTruthy()
    await expect
      .poll(async () => {
        const stored = await storedProgress(other, title)
        return stored === null ? null : Math.round(stored * 100)
      })
      .toBe(shownB)
    await other.getByRole('button', { name: 'Close reader' }).click()
    await expect(other.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()

    /* the library holds both ids, once each, and nothing else was invented:
       the set the book gained is exactly the two highlights made here */
    const gained = await addedIds(page)
    expect(gained.map((entry) => entry.id).sort()).toEqual([entryA.id, entryB!.id].sort())

    /* Both online, cold: each reader reads the library's position and list,
       which is the only place the two sets can agree. */
    for (const device of [page, other]) {
      await openReader(device, title)
      await expect
        .poll(async () => Number((await counter(device).innerText()).replace('%', '')))
        .toBe(shownB)
      await device.getByRole('button', { name: 'Annotations' }).click()
      const panel = device.getByRole('dialog', { name: 'Annotations' })
      await expect(panel.getByRole('article')).toHaveCount(before.length + 2)
      for (const entry of [entryA, entryB!]) {
        await expect(
          panel.getByRole('article').filter({ hasText: entry.excerpt! }),
        ).toHaveCount(1)
      }
      await device.getByRole('button', { name: 'Close panel' }).click()
      await device.getByRole('button', { name: 'Close reader' }).click()
      await expect(device.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
    }
  } finally {
    await otherContext.close()
  }
})

/**
 * Rows straight into the smoke library: importing seventy files would test the
 * importer, which `books.test.ts` already does, not the page (ADR-0039).
 * Returns the library's total, read with the same query the route answers with,
 * so the expectation does not depend on how many books the tests above
 * imported.
 *
 * Idempotent on purpose. `smoke:seed` runs once per Playwright invocation and
 * the web server is never reused, but a CI retry re-runs the whole serial group
 * against the same database: a second batch of seventy rows would make the
 * library total a lie and the "Load more" count unprovable.
 *
 * It writes through `openDatabase`, not a bare handle: the search index is kept
 * by triggers that call the `fold` rule, and that function exists on a
 * connection opened the app's way (ADR-0046).
 */
function seedFiller(count: number): number {
  const db = openDatabase(resolve(smoke.databasePath))
  db.pragma('busy_timeout = 5000')

  const insert = db.prepare(
    `insert into book (title, format, path, size, hash, original_name, title_source, added_at, updated_at)
     values (?, 'epub', ?, 1024, ?, ?, 'file', ?, ?)`,
  )
  const now = Date.now()

  try {
    db.transaction(() => {
      /* the hash prefix is this seeder's own tag: a retry replaces its batch */
      db.prepare(`delete from book where hash like 'smoke-filler-%'`).run()

      for (let index = 0; index < count; index += 1) {
        const name = `smoke-filler-${index}`
        insert.run(
          `Shelf filler ${index}`,
          `books/${name}.epub`,
          name,
          `${name}.epub`,
          now + index,
          now + index,
        )
      }
    })()

    /* the route's own totals statement, without the filters: the shelf's total */
    const row = db
      .prepare('select count(*) as total from book b left join progress p on p.book_id = b.id')
      .get() as { total: number }
    return row.total
  } finally {
    db.close()
  }
}

/**
 * The library is bigger than one page: the first request is bounded, the rest
 * arrives from a control the keyboard can reach, and a search finds a book
 * that was never loaded — because the search is the server's, not a filter
 * over the page (ADR-0039).
 */
test('a shelf larger than one page shows sixty, then loads the rest on request', async ({
  page,
}) => {
  const total = seedFiller(70)
  expect(total).toBeGreaterThan(60)

  await signIn(page)

  const books = shelf(page, 'All books')
  const open = books.getByRole('button', { name: /^Open / })

  /* page one is sixty covers, and the header says so without lying about the library */
  await expect(open).toHaveCount(60)
  await expect(page.getByText(`60 of ${total} books`)).toBeVisible()

  /* "Shelf filler 0" is the oldest filler: it is not among the sixty loaded */
  const search = page.getByRole('textbox', { name: 'Search title, author, subject or genre' })
  await search.fill('filler 0')
  await expect(open).toHaveCount(1)
  await expect(books.getByRole('button', { name: 'Open Shelf filler 0' })).toBeVisible()

  await search.fill('')
  await expect(open).toHaveCount(60)

  const more = page.getByRole('button', { name: 'Load more' })
  await expect(more).toBeVisible()
  await expect(page.getByRole('status')).toHaveText(`Showing 60 of ${total}`)

  /* the button is a real control, not a scroll listener: focus it and press Enter */
  await more.focus()
  await page.keyboard.press('Enter')

  await expect(open).toHaveCount(total)
  await expect(more).toHaveCount(0)
})

/**
 * A subject with a hyphen is one word to the file and two to the reader. The
 * server folds `-` to a space, so `q=body mind` answers with the book; the
 * client used to re-filter that answer with a narrower rule (raw subjects in a
 * joined string), drop the hit, and draw "No books match" under a header that
 * said it matched. A live page is the answer, not a draft to correct (F1).
 */
test('a hyphenated subject is found by the words a reader types', async ({ page }) => {
  const title = 'Hyphenated Subject'
  await signIn(page)
  await importBook(
    page,
    'hyphenated.epub',
    buildReadableEpub({ title, subjects: ['Body-Mind-Spirit'] }),
  )

  const books = shelf(page, 'All books')
  await expect(books.getByRole('button', { name: `Open ${title}` })).toBeVisible()

  const search = page.getByRole('textbox', { name: 'Search title, author, subject or genre' })
  await search.fill('body mind')

  await expect(books.getByRole('button', { name: `Open ${title}` })).toBeVisible()
  await expect(books.getByRole('button', { name: /^Open / })).toHaveCount(1)

  await search.fill('')
})

/**
 * The genre row is the library's facet, so a chip outlives the book that gave
 * it to the row. Deleting the last book of a genre has to take its chip with
 * it at once; otherwise the chip stays and opens an empty shelf until a reload
 * (F4).
 */
test('deleting the last book of a genre takes its chip with it', async ({ page }) => {
  const title = 'Ephemeral Poetry'
  await signIn(page)
  await importBook(
    page,
    'ephemeral.epub',
    buildReadableEpub({ title, subjects: ['Poetry'] }),
  )

  /* The chip drawn right after an import comes from the loaded book, and the
     import only calls `add()`: the server's facet is still empty, so the chip
     would vanish with the book whether the facet is trimmed or not, and the
     test would pass with the fix removed. A reload asks the server for the
     genre row, so Poetry is in the facet — the one set the trim can empty. */
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()

  const genres = page.getByRole('group', { name: 'Filter by genre' })
  const poetry = genres.getByRole('button', { name: 'Poetry' })
  await expect(poetry).toBeVisible()

  await shelf(page, 'All books').getByRole('button', { name: `Open ${title}` }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: `Delete "${title}"?` })
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(confirm).toHaveCount(0)

  await expect(shelf(page, 'All books').getByRole('button', { name: `Open ${title}` })).toHaveCount(0)
  await expect(poetry).toHaveCount(0)
})

/** One progress row the way the reader writes it, so a book is on the rail. */
function markReading(...titles: string[]): void {
  const db = new Database(resolve(smoke.databasePath))

  try {
    const row = db
      .prepare(`select id from book where title in (${titles.map(() => '?').join(', ')}) limit 1`)
      .get(...titles) as { id: number } | undefined
    if (!row) throw new Error(`no book titled ${titles.join(' or ')}`)

    const now = Date.now()
    db.prepare(
      `insert or replace into progress (book_id, cfi, fraction, section, updated_at, captured_at)
       values (?, 'epubcfi(/6/2!/4/2)', 0.25, 0, ?, ?)`,
    ).run(row.id, now, now)
  } finally {
    db.close()
  }
}

/**
 * The rail is its own query, so it is its own state: an edit patched the shelf
 * and the snapshot and left the rail's card with the title the book no longer
 * had, until a full load. Both lists hold the same book, so both are patched
 * (F3).
 */
test('editing a book on the rail updates the card without a reload', async ({ page }) => {
  const title = 'Rail Novel'
  const renamed = 'Rail Novel Retitled'

  await signIn(page)
  await importBook(page, 'rail-novel.epub', buildReadableEpub({ title }))
  markReading(title, renamed)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()

  const rail = shelf(page, 'Continue reading')
  await expect(rail.getByRole('button', { name: `Open ${title}` })).toBeVisible()

  await shelf(page, 'All books').getByRole('button', { name: `Open ${title}` }).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: 'Edit details' })
  await dialog.getByLabel('Title', { exact: true }).fill(renamed)
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await expect(dialog).toHaveCount(0)

  /* the same book, both places: the rail card is not a copy of the old row.
     `exact` because the new title contains the old one */
  await expect(rail.getByRole('button', { name: `Open ${renamed}` })).toBeVisible()
  await expect(rail.getByRole('button', { name: `Open ${title}`, exact: true })).toHaveCount(0)
})

/**
 * A real touch drag of the second handle at the top of a page must not turn
 * the page under the finger. The gesture is driven through the browser
 * input pipeline (CDP touch on a mobile viewport: genuine pointer/touch
 * events reach the paginator), with the selection itself moved through the
 * Selection API between touch steps — each move fires a genuine browser
 * selectionchange task, in realistic order. CDP touch alone cannot drag a
 * native handle in this Chromium build (measured: long-press creates no
 * selection and handle drags move nothing — the touch-selection controller
 * never engages), so the API stands in for the handle's effect on the
 * selection, never for fabricated JS events. Two phases: dragging the lower
 * handle down (forward), paused mid-drag; then a backward selection built
 * up over several changes during a held touch, paused — the shape that used
 * to answer with a page turn under the finger (ADR-0060).
 */
test('a real touch drag of the second handle at the top of a page does not turn back', async ({
  browser,
}) => {
  /* the gesture waits are semantic (they must outlast the engine's 700 ms
     selection debounce), and the landing retries multiply under suite load:
     the default budget is not this test's to spend */
  test.setTimeout(180_000)
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    userAgent:
      'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  })
  const page = await context.newPage()
  try {
    await signIn(page)
    /* open the reader by its URL — the shelf path depends on where earlier
       tests left this book in a long list at a phone width, and this test is
       about the gesture, not the shelf */
    const bookId = await page.evaluate(async (title: string) => {
      const response = await fetch(`/api/books?q=${encodeURIComponent(title)}`)
      if (!response.ok) return null
      const data = (await response.json()) as { books: { id: number; title: string }[] }
      return data.books.find((book) => book.title === title)?.id ?? null
    }, EPUB_TITLE)
    expect(bookId, 'Smoke EPUB not found via the API').toBeTruthy()
    await page.goto(`/?book=${bookId}`)
    await waitForReader(page)
    const settled = await turnToMidChapter2(page)

    const frame = await visibleBookFrameStable(page)
    const frameBox = await (await frame.frameElement()).evaluate((el) => {
      const r = (el as Element).getBoundingClientRect()
      return { x: r.left, y: r.top, width: r.width, height: r.height }
    })
    const viewport = page.viewportSize() ?? { width: 390, height: 844 }

    /* stand in for the browser's handle drag: __expandTo/__backwardTo move
       the selection through the API, firing genuine selectionchange tasks */
    await frame.evaluate(() => {
      const w = window as unknown as {
        __anchor: Text | null
        __anchorEnd: number
        __expandTo: (chars: number) => void
        __backwardTo: (chars: number) => void
      }
      w.__anchor = null
      w.__anchorEnd = 0
      const textNodes = (): Text[] => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
        const nodes: Text[] = []
        for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text)
        return nodes
      }
      w.__expandTo = (chars: number) => {
        const nodes = textNodes()
        const startIdx = nodes.indexOf(w.__anchor!)
        let left = chars
        let endNode = nodes[startIdx]
        let endOffset = 0
        for (let i = startIdx; i < nodes.length; i += 1) {
          const len = nodes[i].nodeValue!.length
          if (left <= len) {
            endNode = nodes[i]
            endOffset = left
            break
          }
          left -= len
        }
        document.getSelection()!.setBaseAndExtent(w.__anchor!, 0, endNode, endOffset)
      }
      w.__backwardTo = (chars: number) => {
        const nodes = textNodes()
        const anchorIdx = nodes.indexOf(w.__anchor!)
        let left = chars
        let focusNode = w.__anchor!
        let focusOffset = w.__anchorEnd
        for (let i = anchorIdx; i >= 0; i -= 1) {
          const available = i === anchorIdx ? w.__anchorEnd : nodes[i].nodeValue!.length
          if (left <= available) {
            focusNode = nodes[i]
            focusOffset = (i === anchorIdx ? w.__anchorEnd : nodes[i].nodeValue!.length) - left
            break
          }
          left -= available
        }
        document.getSelection()!.setBaseAndExtent(w.__anchor!, w.__anchorEnd, focusNode, focusOffset)
      }
    })

    /* the first word of the first paragraph near the top of the page, in
       main-viewport coordinates. The word's own fragment rect is tested
       against the viewport: a paragraph spanning columns reports one union
       rect across all of them */
    const word = await frame.evaluate(
      ({ fb, vw, vh }: { fb: { x: number; y: number }; vw: number; vh: number }) => {
        const paragraphs = [...document.querySelectorAll('p')]
        for (let index = 0; index < paragraphs.length; index += 1) {
          const text = paragraphs[index].firstChild
          if (!text?.textContent) continue
          const space = text.textContent.indexOf(' ')
          const range = document.createRange()
          range.setStart(text, 0)
          range.setEnd(text, space > 0 ? space : Math.min(10, text.textContent.length))
          const wr = range.getClientRects()[0]
          if (!wr || wr.width === 0) continue
          const left = fb.x + wr.left
          const top = fb.y + wr.top
          const right = fb.x + wr.right
          const bottom = fb.y + wr.bottom
          if (right <= 0 || left >= vw || bottom <= 0 || top < 0 || top > 300 || top >= vh) continue
          return {
            center: { x: left + wr.width / 2, y: top + wr.height / 2 },
            endHandle: { x: right, y: bottom + 4 },
            text: range.toString(),
            paragraphIndex: index,
          }
        }
        return null
      },
      { fb: frameBox, vw: viewport.width, vh: viewport.height },
    )
    if (!word) throw new Error('no word near the top of the page')
    await frame.evaluate(
      ({ index, length }: { index: number; length: number }) => {
        const w = window as unknown as { __anchor: Text | null; __anchorEnd: number }
        const text = document.querySelectorAll('p')[index]?.firstChild as Text
        w.__anchor = text
        w.__anchorEnd = length
      },
      { index: word.paragraphIndex, length: word.text.length },
    )

    const cdp = await context.newCDPSession(page)
    const touch = async (type: 'touchStart' | 'touchMove' | 'touchEnd', x: number, y: number) => {
      await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x, y, id: 1 }] })
    }
    const expandTo = (chars: number) =>
      frame.evaluate((n: number) => {
        const w = window as unknown as { __expandTo: (chars: number) => void }
        w.__expandTo(n)
      }, chars)
    const backwardTo = (chars: number) =>
      frame.evaluate((n: number) => {
        const w = window as unknown as { __backwardTo: (chars: number) => void }
        w.__backwardTo(n)
      }, chars)

    /* grab the lower handle for real and drag it down in steps, pausing
       mid-drag with the finger still down */
    await expandTo(word.text.length)
    await page.waitForTimeout(400)
    const handle = word.endHandle
    await touch('touchStart', handle.x, handle.y)
    await page.waitForTimeout(150)
    for (const [dx, dy, chars] of [
      [6, 36, 40],
      [12, 80, 120],
      [18, 120, 220],
    ] as const) {
      await touch('touchMove', handle.x + dx, handle.y + dy)
      await expandTo(chars)
      await page.waitForTimeout(150)
    }
    await page.waitForTimeout(1100)
    expect(
      await counterTextOf(page),
      'the page turned during the pause mid-drag, finger still down',
    ).toBe(settled)
    for (const [dx, dy, chars] of [
      [26, 170, 300],
      [32, 210, 380],
    ] as const) {
      await touch('touchMove', handle.x + dx, handle.y + dy)
      await expandTo(chars)
      await page.waitForTimeout(150)
    }
    await touch('touchEnd', handle.x + 32, handle.y + 210)
    await page.waitForTimeout(900)
    expect(await counterTextOf(page), 'the page turned on lift').toBe(settled)
    const expanded = await frame.evaluate(() => document.getSelection()?.toString().length ?? 0)
    expect(expanded).toBeGreaterThan(word.text.length)

    /* a backward selection built up over several changes during a held
       touch, then a pause: the shape that used to turn the page back under
       the finger mid-gesture */
    await frame.evaluate(() => document.getSelection()!.removeAllRanges())
    await page.waitForTimeout(300)
    await touch('touchStart', word.center.x, word.center.y)
    await page.waitForTimeout(150)
    for (const [dx, dy, chars] of [
      [-4, -18, 60],
      [-8, -36, 180],
      [-12, -54, 420],
    ] as const) {
      await touch('touchMove', word.center.x + dx, word.center.y + dy)
      await backwardTo(chars)
      await page.waitForTimeout(150)
    }
    await page.waitForTimeout(1100)
    expect(
      await counterTextOf(page),
      'the page turned back during the pause on a backward selection, finger still down',
    ).toBe(settled)
    await touch('touchEnd', word.center.x - 12, word.center.y - 54)
    await page.waitForTimeout(600)
    expect(await counterTextOf(page), 'the page turned back on lift').toBe(settled)

    /* phase 3: the first moves of a drag BEFORE any selectionchange of this
       touch lands (the lag a saturated phone adds between the browser moving
       the selection and the paginator hearing about it): the page must not
       scroll under the finger at all, or the browser resolves the handle
       against shifted layout — for a handle at the top-left of a page, the
       previous column's text ends up under the finger. The selection only
       expands after those moves. */
    const frameXOf = async () => {
      try {
        return await (await frame.frameElement()).evaluate((el) => (el as Element).getBoundingClientRect().x)
      } catch {
        return Number.NaN
      }
    }
    await frame.evaluate(() => document.getSelection()!.removeAllRanges())
    await expandTo(word.text.length)
    await page.waitForTimeout(300)
    const x0 = await frameXOf()
    await touch('touchStart', handle.x, handle.y)
    await page.waitForTimeout(150)
    for (const [dx, dy] of [
      [12, 10],
      [26, 20],
      [40, 30],
    ] as const) {
      await touch('touchMove', handle.x + dx, handle.y + dy)
      await page.waitForTimeout(150)
      expect(
        Math.abs((await frameXOf()) - x0),
        'the page scrolled under the finger before the first selectionchange of the drag',
      ).toBeLessThan(2)
    }
    await expandTo(300)
    await page.waitForTimeout(200)
    for (const [dx, dy, chars] of [
      [52, 70, 340],
      [64, 120, 380],
    ] as const) {
      await touch('touchMove', handle.x + dx, handle.y + dy)
      await expandTo(chars)
      await page.waitForTimeout(150)
    }
    await touch('touchEnd', handle.x + 64, handle.y + 120)
    await page.waitForTimeout(600)
    expect(await counterTextOf(page), 'the page turned after the lagged drag').toBe(settled)

    await page.getByRole('button', { name: 'Close reader' }).click()
    await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
  } finally {
    await context.close()
  }
})

/**
 * A saved CFI is resolved against the opened book before `init`; a CFI naming a
 * spine item this book does not have answers index -1 (ADR-0022, ADR-0024) and
 * must fall back to the text start instead of handing `init` a position the
 * engine silently refuses, which leaves a blank page under "ready".
 */
test('a saved CFI that does not resolve opens at the text start', async ({ page }) => {
  const title = `Smoke Bad CFI ${randomUUID()}`
  await signIn(page)
  await importBook(page, 'smoke-bad-cfi.epub', buildReadableEpub({ title }))

  const catalogue = (await (
    await page.request.get(`/api/books?q=${encodeURIComponent(title)}&limit=60`)
  ).json()) as { books: Array<{ id: number; title: string }> }
  const book = catalogue.books.find((candidate) => candidate.title === title)
  expect(book).toBeTruthy()

  const saved = await page.request.put(`/api/books/${book!.id}/progress`, {
    data: { cfi: 'epubcfi(/6/1000!/4/2)', fraction: 0, section: 0 },
  })
  expect(saved.ok()).toBe(true)

  await shelf(page, 'All books').getByRole('button', { name: `Open ${title}` }).click()
  await page.getByRole('button', { name: 'Read' }).click()
  await expect.poll(() => readerText(page)).toContain('Chapter 1')

  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})

/**
 * Opening a book is a read, not a write (ADR-0072). The engine keeps emitting
 * relocates for the page it landed on after `init` resolves; none of those is a
 * move the owner made, so no progress PUT may leave the reader without a turn.
 */
test('opening a book does not write a position', async ({ page }) => {
  const title = `Smoke Open Only ${randomUUID()}`
  await signIn(page)
  await importBook(page, 'smoke-open-only.epub', buildReadableEpub({ title }))

  const writes: unknown[] = []
  await page.route('**/api/books/*/progress', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    writes.push(route.request().postDataJSON())
    return route.continue()
  })

  await openReader(page, title)
  await page.waitForTimeout(1500)
  expect(writes).toHaveLength(0)

  /* close flushes any pending position; there must be none to flush */
  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
  expect(writes).toHaveLength(0)

  await page.unroute('**/api/books/*/progress')
})

/**
 * The shelf holds no catalogue copy of its own: a page the server did not
 * answer is an error, not the previous page under the new filter label
 * (ADR-0039). A failed query must replace the stale shelf with the alert and
 * its Try again action.
 */
test('a failed shelf load is an error, not the previous shelf', async ({ page }) => {
  const title = `Smoke Failed Load ${randomUUID()}`
  await signIn(page)
  await importBook(page, 'smoke-failed-load.epub', buildReadableEpub({ title }))

  const books = shelf(page, 'All books')
  await expect(books.getByRole('button', { name: `Open ${title}` })).toBeVisible()

  await page.route('**/api/books**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (request.method() !== 'GET' || url.pathname !== '/api/books') return route.continue()
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: '{"error":"server_error"}',
    })
  })

  await page
    .getByRole('group', { name: 'Filter the shelf' })
    .getByRole('button', { name: 'EPUB', exact: true })
    .click()

  const alert = page.getByRole('alert').filter({ hasText: 'The library could not load' })
  await expect(alert).toBeVisible()
  await expect(alert.getByRole('button', { name: 'Try again' })).toBeVisible()
  await expect(books.getByRole('button', { name: `Open ${title}` })).toHaveCount(0)

  await page.unroute('**/api/books**')
})

/**
 * Overlays nest: the book drawer stays open while the delete confirmation sits
 * over it. One Escape belongs to the confirmation alone, and the page scroll
 * lock belongs to the drawer until the drawer itself closes.
 */
test('nested overlays close one at a time and release the scroll lock', async ({ page }) => {
  const title = `Smoke Nested Overlay ${randomUUID()}`
  await signIn(page)
  await importBook(page, 'smoke-nested-overlay.epub', buildReadableEpub({ title }))

  const opener = shelf(page, 'All books').getByRole('button', { name: `Open ${title}` })
  await opener.click()

  const drawer = page.getByRole('dialog', { name: title })
  await expect(drawer).toBeVisible()
  await expect(page.locator('body')).toHaveCSS('overflow', 'hidden')

  await drawer.getByRole('button', { name: 'Delete', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: `Delete "${title}"?` })
  await expect(confirm).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(confirm).toHaveCount(0)
  const afterFirst = await page.evaluate(() => ({
    dialogs: document.querySelectorAll('[role="dialog"]').length,
    overflow: document.body.style.overflow,
  }))
  expect(afterFirst, 'one Escape closes only the top overlay and keeps the lock').toEqual({
    dialogs: 1,
    overflow: 'hidden',
  })
  await expect(drawer).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  const afterSecond = await page.evaluate(() => ({
    dialogs: document.querySelectorAll('[role="dialog"]').length,
    overflow: document.body.style.overflow,
  }))
  expect(afterSecond).toEqual({ dialogs: 0, overflow: '' })
  await expect(page.locator('body')).toHaveCSS('overflow', 'visible')
})

/**
 * Re-importing bytes already in the library writes no row: the shelf keeps its
 * order and the header keeps its count. Prepending the duplicate would move an
 * older book to the head of `(added_at desc, id desc)` (ADR-0039).
 */
test('a duplicate import leaves the shelf order and count unchanged', async ({ page }) => {
  const older = `Smoke Duplicate Older ${randomUUID()}`
  const newer = `Smoke Duplicate Newer ${randomUUID()}`
  const olderBytes = buildReadableEpub({ title: older })

  await signIn(page)
  await importBook(page, 'duplicate-older.epub', olderBytes)
  await importBook(page, 'duplicate-newer.epub', buildReadableEpub({ title: newer }))

  const books = shelf(page, 'All books')
  const cards = books.getByRole('button', { name: /^Open / })
  const header = page.locator('main p').filter({ hasText: 'on the server' })

  await expect(cards.nth(0)).toHaveAttribute('aria-label', `Open ${newer}`)
  await expect(cards.nth(1)).toHaveAttribute('aria-label', `Open ${older}`)
  const beforeHeader = await header.innerText()

  await importBook(page, 'duplicate-older-again.epub', olderBytes)

  await expect(cards.nth(0)).toHaveAttribute('aria-label', `Open ${newer}`)
  await expect(cards.nth(1)).toHaveAttribute('aria-label', `Open ${older}`)
  await expect(header).toHaveText(beforeHeader)
})

/**
 * A duplicate of a book that lives on page two wrote no row: it must not be
 * stitched onto page one, where the count above the shelf would disagree with
 * the 60 covers the server answered.
 */
test('a duplicate from another page is not inserted onto page one', async ({ page }) => {
  const older = `Smoke Duplicate Deep ${randomUUID()}`
  const bytes = buildReadableEpub({ title: older })

  await signIn(page)
  await importBook(page, 'duplicate-deep.epub', bytes)

  const total = seedFiller(70)
  expect(total).toBeGreaterThan(60)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()

  const books = shelf(page, 'All books')
  const cards = books.getByRole('button', { name: /^Open / })
  const header = page.locator('main p').filter({ hasText: 'on the server' })

  await expect(cards).toHaveCount(60)
  await expect(books.getByRole('button', { name: `Open ${older}` })).toHaveCount(0)
  await expect(header).toContainText(`60 of ${total} books ·`)

  await importBook(page, 'duplicate-deep-again.epub', bytes)

  await expect(cards).toHaveCount(60)
  await expect(books.getByRole('button', { name: `Open ${older}` })).toHaveCount(0)
  await expect(header).toContainText(`60 of ${total} books ·`)
})

/**
 * The shelf is the server's answer to the active query: an edit that clears
 * `needsReview` while the Unclassified chip is pressed removes the card and
 * drops the header count with it, instead of leaving a row the query excludes.
 */
test('an edit that leaves the active filter takes the card and count with it', async ({
  page,
}) => {
  const stem = `Smoke Unclassified ${randomUUID()}`
  await signIn(page)
  await importBook(page, `${stem}.epub`, buildEpub({ cover: false }))

  await page
    .getByRole('group', { name: 'Filter the shelf' })
    .getByRole('button', { name: 'Unclassified', exact: true })
    .click()

  const books = shelf(page, 'All books')
  await expect(books.getByRole('button', { name: `Open ${stem}` })).toBeVisible()

  const before = (await (
    await page.request.get('/api/books?needsReview=true&limit=60')
  ).json()) as { total: number }
  expect(before.total).toBeGreaterThanOrEqual(1)
  const header = page.locator('main p').filter({ hasText: 'on the server' })
  const beforeCount = `${before.total} ${before.total === 1 ? 'book' : 'books'} ·`
  await expect(header).toContainText(beforeCount)

  await books.getByRole('button', { name: `Open ${stem}` }).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: 'Edit details' })
  const editedTitle = `Edited ${randomUUID()}`
  await dialog.getByLabel('Title', { exact: true }).fill(editedTitle)
  await dialog.getByLabel('Authors', { exact: true }).fill('A. Author')
  await dialog.getByRole('button', { name: 'Save changes' }).click()
  await expect(dialog).toHaveCount(0)

  await expect(books.getByRole('button', { name: `Open ${editedTitle}` })).toHaveCount(0)
  const after = before.total - 1
  const afterCount = `${after} ${after === 1 ? 'book' : 'books'} ·`
  await expect(header).toContainText(afterCount)
})

/**
 * A book's own stylesheet does not own the reading theme's colours: a
 * publisher that boxes its headings in a pale fill (Calibre conversions do)
 * must not leave light boxes carrying the night theme's pale ink. The after
 * sheet flattens the paint on every descendant, keeps the publisher's border,
 * and leaves links on the theme's accent.
 */
test('the reading theme overrides a book that paints its own headings', async ({ page }) => {
  const title = `Smoke Painted ${randomUUID()}`
  await signIn(page)
  await importBook(page, 'painted.epub', buildReadableEpub({ title, publisherPaint: true }))
  await openReader(page, title)

  await page.getByRole('button', { name: 'Reading settings' }).click()
  await page.getByRole('tab', { name: 'Night' }).click()
  await page.getByRole('button', { name: 'Done' }).click()

  const night = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement)
    const color = (property: string) => {
      const probe = document.createElement('span')
      probe.style.color = root.getPropertyValue(property).trim()
      document.body.append(probe)
      const value = getComputedStyle(probe).color
      probe.remove()
      return value
    }
    return {
      background: color('--reader-night-bg'),
      ink: color('--reader-night-ink'),
      accent: color('--reader-night-accent'),
    }
  })

  const frame = await visibleBookFrame(page)
  const paint = () =>
    frame.evaluate(() => {
      const read = (selector: string) => {
        const element = document.querySelector(selector)
        if (!element) throw new Error(`missing ${selector}`)
        const style = getComputedStyle(element)
        return { background: style.backgroundColor, color: style.color }
      }
      const heading = document.querySelector('h1')
      if (!heading) throw new Error('missing h1')
      return {
        body: read('body'),
        heading: read('h1'),
        subtitle: read('h2'),
        link: read('a'),
        headingBorder: getComputedStyle(heading).borderTopWidth,
      }
    })

  await expect.poll(async () => (await paint()).body.background).toBe(night.background)
  const colors = await paint()
  expect(colors.heading.background).toBe('rgba(0, 0, 0, 0)')
  expect(colors.heading.color).toBe(night.ink)
  expect(colors.subtitle.background).toBe('rgba(0, 0, 0, 0)')
  expect(colors.subtitle.color).toBe(night.ink)
  expect(colors.link.color).toBe(night.accent)
  expect(colors.headingBorder).toBe('1px')

  await page.getByRole('button', { name: 'Close reader' }).click()
  await expect(page.getByRole('heading', { name: 'Shelf', exact: true })).toBeVisible()
})
