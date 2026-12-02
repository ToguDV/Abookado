#!/usr/bin/env node
/**
 * The real client against the container: sign in, shelf, live search, open an
 * EPUB, open a PDF by range, and the service worker's install (which precaches
 * the vendored engine — a 404 or wrong MIME there fails silently in a browser
 * and loudly here).
 *
 *   node .tmp/perf/browser.mjs --base http://127.0.0.1:8080 --label 128m-quarter-cpu
 */
import { chromium } from '@playwright/test'

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, index, all) => {
    if (value.startsWith('--')) pairs.push([value.slice(2), all[index + 1]])
    return pairs
  }, []),
)

const base = args.base ?? 'http://127.0.0.1:8080'
const label = args.label ?? 'browser'
const password = args.password ?? 'loadtest-password'

const browser = await chromium.launch()
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const page = await context.newPage()

const consoleErrors = []
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 200))
})
page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`.slice(0, 200)))
const rangeResponses = []
page.on('response', (response) => {
  if (response.status() === 206) rangeResponses.push(response.url())
})
const failedRequests = []
page.on('requestfailed', (request) => failedRequests.push(`${request.url()} ${request.failure()?.errorText}`))

const timings = {}

let started = performance.now()
await page.goto(base, { waitUntil: 'load' })
await page.getByLabel('Username', { exact: true }).fill('owner')
await page.getByLabel('Password', { exact: true }).fill(password)
await page.getByRole('button', { name: 'Sign in' }).click()
await page.getByRole('heading', { name: 'Shelf', exact: true }).waitFor({ state: 'visible' })
await page.locator('button[aria-label^="Open "]').first().waitFor()
timings.signInAndShelfMs = Math.round(performance.now() - started)

const shelfCards = await page.locator('button[aria-label^="Open "]').count()
timings.shelfCards = shelfCards

/* the service worker: registered, activated, and its install did not throw */
timings.serviceWorker = await page.evaluate(async () => {
  if (!('serviceWorker' in navigator)) return 'unsupported'
  const registration = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise((resolve) => setTimeout(() => resolve(null), 15000)),
  ])
  return registration ? 'ready' : 'not-ready-in-15s'
})

/* live search: one keystroke at a time, the way a person types */
started = performance.now()
const search = page.getByRole('searchbox').or(page.getByPlaceholder(/search/i)).first()
await search.fill('reader book 1')
await page.locator('button[aria-label^="Open "]').first().waitFor()
const firstCardLabel = await page.locator('button[aria-label^="Open "]').first().getAttribute('aria-label')
timings.searchMs = Math.round(performance.now() - started)
timings.searchFirstHit = firstCardLabel

try {
/* open an EPUB: the engine comes from /vendor and renders in a blob frame */
started = performance.now()
await page.locator('button[aria-label^="Open "]').first().click()
await page.getByRole('button', { name: 'Read', exact: true }).click()
await page.getByRole('button', { name: 'Close reader' }).waitFor({ state: 'visible' })
const frame = await (async () => {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const candidate = page.frames().find((entry) => entry.url().startsWith('blob:'))
    if (candidate) {
      const text = await candidate.locator('body').innerText().catch(() => '')
      if (text.trim().length > 0) return text
    }
    await page.waitForTimeout(250)
  }
  return ''
})()
timings.epubOpenMs = Math.round(performance.now() - started)
timings.epubTextSample = frame.slice(0, 80).replace(/\s+/g, ' ')
console.log('debug: readerHtml', (await page.locator('body').innerText()).slice(0, 400).replace(/\s+/g, ' '))
await page.screenshot({ path: '.tmp/perf/reader.png' })
await page.getByRole('button', { name: 'Close reader' }).click()

/* open the big PDF: it opens over byte ranges, so this exercises the range path */
started = performance.now()
await search.fill('a large document')
await page.locator('button[aria-label^="Open "]').first().waitFor()
await page.locator('button[aria-label^="Open "]').first().click()
await page.getByRole('button', { name: 'Read', exact: true }).click()
await page.getByRole('button', { name: 'Close reader' }).waitFor({ state: 'visible' })
const pdfCounter = await page.locator('footer').getByText(/^(\d+%|\d+ \/ \d+)$/).first().textContent().catch(() => '')
timings.pdfOpenMs = Math.round(performance.now() - started)
timings.pdfCounter = pdfCounter?.trim()
timings.pdfRangeRequests = rangeResponses.length
timings.pdfRangeBytes = rangeResponses.length ? 'bytes via 206' : 'none'

} catch (error) {
  console.log(`✖ browser flow failed at: ${error.message.split('\n')[0]}`)
  await page.screenshot({ path: '.tmp/perf/reader-failed.png' })
  console.log('  page text:', (await page.locator('body').innerText()).slice(0, 500).replace(/\s+/g, ' '))
}
console.log(
  `${label} · browser: sign-in+shelf ${timings.signInAndShelfMs} ms (${shelfCards} cards), ` +
    `search ${timings.searchMs} ms → "${timings.searchFirstHit}", ` +
    `epub ${timings.epubOpenMs} ms ("${timings.epubTextSample}"), ` +
    `pdf ${timings.pdfOpenMs} ms (${timings.pdfCounter}, ${timings.pdfRangeRequests} × 206), ` +
    `sw ${timings.serviceWorker}`,
)
console.log(`  console errors: ${consoleErrors.length}${consoleErrors.length ? ' → ' + consoleErrors.slice(0, 3).join(' | ') : ''}`)
console.log(`  failed requests: ${failedRequests.length}${failedRequests.length ? ' → ' + failedRequests.slice(0, 3).join(' | ') : ''}`)

await browser.close()
