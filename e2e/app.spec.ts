import { expect, test, type Page } from '@playwright/test'
import { buildReadableEpub, buildReadablePdf } from '../server/test/fixtures.ts'
import { smoke } from './env'

/**
 * The smoke suite: the real client, the real API, the real engine, files built
 * to spec. Everything here was verified by hand once — the point of the file is
 * that nobody has to verify it by hand again.
 *
 * It cannot look inside the reader: `foliate-view` attaches a closed shadow
 * root. What it can see is what a person sees — the toolbar readout, the text
 * the engine laid out in its content frame, the shelf after the fact — and that
 * turns out to be enough to tell "the book opened" from "the spinner stopped".
 */

const EPUB_TITLE = 'Smoke EPUB'
const PDF_TITLE = 'Smoke PDF'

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

test('a PDF opens in the fixed-layout renderer and turns pages', async ({ page }) => {
  await signIn(page)

  await importBook(page, 'smoke-doc.pdf', buildReadablePdf({ title: PDF_TITLE, pages: 3 }))
  await openReader(page, PDF_TITLE)

  /* fixed layout counts pages, so the readout is `page / pages` from the start */
  await expect(counter(page)).toHaveText('1 / 3')
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(counter(page)).toHaveText('2 / 3')

  /* a page bookmark is what a PDF gets: text highlights are EPUB-only */
  await page.getByRole('button', { name: 'Bookmark page' }).click()
  await expect(page.getByRole('button', { name: 'Remove bookmark' })).toBeVisible()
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
