import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { buildApp } from './app.ts'
import { loadConfig } from './config.ts'
import { openDatabase } from './db.ts'

/**
 * The one container serves the client as well as the API (ADR-0049), so the
 * sharp edges nginx used to own are the server's now: a `.mjs` content type, a
 * missing asset that must not answer with the shell, and a cache policy per
 * path. Every case below is one of them.
 */

/* big enough to clear the 1 KiB gzip threshold, so the encoding is really tested */
const SHELL =
  '<!doctype html><html><head><title>Library</title></head><body><div id="root"></div>' +
  '<!-- the shell is long enough to compress -->'.repeat(60) +
  '</body></html>'

const dirs: string[] = []

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function site(options: { build?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'library-site-'))
  dirs.push(dir)

  const webRoot = join(dir, 'dist')
  if (options.build !== false) {
    mkdirSync(join(webRoot, 'assets'), { recursive: true })
    mkdirSync(join(webRoot, 'components'), { recursive: true })
    mkdirSync(join(webRoot, 'vendor', 'foliate-js'), { recursive: true })

    writeFileSync(join(webRoot, 'index.html'), SHELL)
    writeFileSync(
      join(webRoot, 'components', 'index.html'),
      '<!doctype html><html><body><div id="sheet"></div></body></html>',
    )
    writeFileSync(join(webRoot, 'assets', 'index-abc123.js'), 'export const app = 1\n')
    writeFileSync(join(webRoot, 'vendor', 'foliate-js', 'view.js'), 'export const view = 1\n')
    /* the extension nginx's table had no entry for: the whole reason for the smoke script */
    writeFileSync(join(webRoot, 'vendor', 'foliate-js', 'pdf.mjs'), 'export default 1\n')
    writeFileSync(join(webRoot, 'sw.js'), "self.addEventListener('install', () => {})\n")
    writeFileSync(join(webRoot, 'manifest.webmanifest'), '{"name":"Library"}')
  }

  const config = loadConfig({
    databasePath: ':memory:',
    dataDir: join(dir, 'data'),
    webRoot,
    cookieSecure: false,
  })

  return { app: buildApp({ db: openDatabase(':memory:'), config }), dir, webRoot }
}

test('the app is `/`, the sheet is `/components/`, and the slash-less form redirects', async () => {
  const { app } = site()

  const root = await app.inject({ method: 'GET', url: '/' })
  assert.equal(root.statusCode, 200)
  assert.match(String(root.headers['content-type']), /^text\/html/)
  assert.match(root.body, /id="root"/)
  assert.equal(root.headers['cache-control'], 'no-cache')

  const redirect = await app.inject({ method: 'GET', url: '/components' })
  assert.equal(redirect.statusCode, 301)
  assert.equal(redirect.headers.location, '/components/')

  const sheet = await app.inject({ method: 'GET', url: '/components/' })
  assert.equal(sheet.statusCode, 200)
  assert.match(sheet.body, /id="sheet"/)
  assert.equal(sheet.headers['cache-control'], 'no-cache')

  await app.close()
})

test('a `.mjs` module keeps a JavaScript type, and vendored files cache for a day', async () => {
  const { app } = site()

  for (const path of ['/vendor/foliate-js/pdf.mjs', '/vendor/foliate-js/view.js']) {
    const response = await app.inject({ method: 'GET', url: path })
    assert.equal(response.statusCode, 200, path)
    assert.match(String(response.headers['content-type']), /^application\/javascript/, path)
    assert.equal(response.headers['cache-control'], 'public, max-age=86400', path)
  }

  await app.close()
})

test('a hashed asset is immutable, the worker and the manifest revalidate', async () => {
  const { app } = site()

  const asset = await app.inject({ method: 'GET', url: '/assets/index-abc123.js' })
  assert.equal(asset.statusCode, 200)
  assert.equal(asset.headers['cache-control'], 'public, max-age=31536000, immutable')

  const worker = await app.inject({ method: 'GET', url: '/sw.js' })
  assert.equal(worker.headers['cache-control'], 'no-cache')

  const manifest = await app.inject({ method: 'GET', url: '/manifest.webmanifest' })
  assert.equal(manifest.headers['cache-control'], 'no-cache')
  assert.equal(manifest.headers['content-type'], 'application/manifest+json')

  await app.close()
})

test('a missing file is the API 404, never the shell', async () => {
  const { app } = site()

  for (const url of ['/assets/index-nope.js', '/vendor/foliate-js/gone.mjs', '/somewhere']) {
    const response = await app.inject({ method: 'GET', url })
    assert.equal(response.statusCode, 404, url)
    assert.deepEqual(response.json(), { error: 'not_found' }, url)
    assert.doesNotMatch(response.body, /id="root"/, url)
  }

  /* an unknown API path is a 404 too, not the static table's business */
  const api = await app.inject({ method: 'GET', url: '/api/nope' })
  assert.equal(api.statusCode, 404)
  assert.deepEqual(api.json(), { error: 'not_found' })
  assert.equal(api.headers['cache-control'], 'no-store')

  await app.close()
})

test('the shell is gzipped when the client asks for it', async () => {
  const { app } = site()

  const compressed = await app.inject({
    method: 'GET',
    url: '/',
    headers: { 'accept-encoding': 'gzip' },
  })
  assert.equal(compressed.statusCode, 200)
  assert.equal(compressed.headers['content-encoding'], 'gzip')
  assert.equal(compressed.headers.vary, 'accept-encoding')
  assert.match(gunzipSync(compressed.rawPayload).toString('utf8'), /id="root"/)

  const plain = await app.inject({
    method: 'GET',
    url: '/',
    headers: { 'accept-encoding': 'identity' },
  })
  assert.equal(plain.headers['content-encoding'], undefined)
  assert.match(plain.body, /id="root"/)

  await app.close()
})

test('without a build the API answers and `/` is still a 404', async () => {
  const { app } = site({ build: false })

  const health = await app.inject({ method: 'GET', url: '/api/health' })
  assert.equal(health.statusCode, 200)
  assert.equal(health.headers['cache-control'], 'no-store')

  const root = await app.inject({ method: 'GET', url: '/' })
  assert.equal(root.statusCode, 404)
  assert.deepEqual(root.json(), { error: 'not_found' })

  await app.close()
})
