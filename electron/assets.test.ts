/*
 * The `app://` path table, and the refusals that are the reason it is a table.
 *
 * The positive cases are the files a Vite build actually emits, so a build that
 * starts naming a source map is a failing test rather than a silent download.
 * The negative cases are the ones a renderer can be talked into asking for:
 * traversal written plainly, traversal escaped, an absolute path of each shape,
 * and an extension nobody chose to ship.
 */
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assetFor } from './assets.ts'

/** A root that is never read: `assetFor` answers from the path alone. */
const ROOT = join(tmpdir(), 'library-dist-desktop')

function served(pathname: string) {
  const asset = assetFor(ROOT, pathname)
  assert.notEqual(asset, null, `${pathname} should be served`)
  return asset!
}

test('the root is the index', () => {
  const index = { file: join(ROOT, 'index.html'), type: 'text/html; charset=utf-8' }
  assert.deepEqual(served('/'), index)
  assert.deepEqual(served('/index.html'), index)
})

test('the build of the screen is served under its root', () => {
  /* what `npm run desktop:assets` writes, one file at a time */
  assert.deepEqual(served('/assets/index-abc123.js'), {
    file: join(ROOT, 'assets/index-abc123.js'),
    type: 'text/javascript; charset=utf-8',
  })
  assert.deepEqual(served('/assets/index-abc123.css'), {
    file: join(ROOT, 'assets/index-abc123.css'),
    type: 'text/css; charset=utf-8',
  })
})

test('the table is the whole list of types', () => {
  const expected: [string, string][] = [
    ['/page.html', 'text/html; charset=utf-8'],
    ['/style.css', 'text/css; charset=utf-8'],
    ['/module.mjs', 'text/javascript; charset=utf-8'],
    ['/manifest.json', 'application/json; charset=utf-8'],
    ['/icon.svg', 'image/svg+xml'],
    ['/icon.png', 'image/png'],
    ['/favicon.ico', 'image/x-icon'],
    ['/inter.woff2', 'font/woff2'],
  ]
  for (const [pathname, type] of expected) {
    assert.equal(served(pathname).type, type, pathname)
  }
})

test('traversal is refused, written plainly', () => {
  assert.equal(assetFor(ROOT, '/../desktop.json'), null)
  assert.equal(assetFor(ROOT, '/../library/desktop.json'), null)
  assert.equal(assetFor(ROOT, '/assets/../../desktop.json'), null)
  /* even when the rest of the path would have been a file in the table */
  assert.equal(assetFor(ROOT, '/assets/../index.html'), null)
})

test('traversal is refused when it is escaped', () => {
  /* the URL escapes the segment; decoding is what turns it back into `..` */
  assert.equal(assetFor(ROOT, '/%2e%2e/desktop.json'), null)
  assert.equal(assetFor(ROOT, '/assets/%2E%2E/%2E%2E/desktop.json'), null)
  assert.equal(assetFor(ROOT, '/..%2Fdesktop.json'), null)
})

test('an absolute path is refused in every shape', () => {
  /* a second slash is how a URL spells the root of the filesystem */
  assert.equal(assetFor(ROOT, '//etc/passwd.json'), null)
  /* a drive letter is the same idea on the other platform */
  assert.equal(assetFor(ROOT, '/C:/Users/owner/desktop.json'), null)
  assert.equal(assetFor(ROOT, '/c:/desktop.json'), null)
  /* and a path that is not rooted in the scheme at all names no file here */
  assert.equal(assetFor(ROOT, 'etc/passwd.json'), null)
  assert.equal(assetFor(ROOT, ''), null)
})

test('a type outside the table is refused, not guessed', () => {
  assert.equal(assetFor(ROOT, '/main.ts'), null)
  assert.equal(assetFor(ROOT, '/assets/index-abc123.js.map'), null)
  assert.equal(assetFor(ROOT, '/LICENSE'), null)
  /* a name with no extension has no type either */
  assert.equal(assetFor(ROOT, '/assets/'), null)
})

test('a NUL byte and an unreadable escape are refusals', () => {
  /* the NUL would truncate the name inside `open`, so a suffix check on it
     would be checking a different file than the one served */
  assert.equal(assetFor(ROOT, '/index.html%00.png'), null)
  assert.equal(assetFor(ROOT, '/index.html\u0000.png'), null)
  /* `decodeURIComponent` refuses a stray `%`, and so does the scheme */
  assert.equal(assetFor(ROOT, '/%zz.png'), null)
})
