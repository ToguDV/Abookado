/**
 * The window policies, checked without a window.
 *
 * Every case here is one the previous shell was tested with, plus the two the
 * port added: the external handoff (which had no test there because its clock
 * was a static inside a function) and the `(n)` counter. `policy.ts`
 * imports nothing from `electron`, so `node:test` is enough to hold it to its
 * word. The load-failure classification (ADR-0055) is the last group: which
 * sentence a dead address, a refused certificate and an unknown code each
 * get, pinned by code because Chromium's numbers are the whole input.
 */
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { after, test } from 'node:test'
import {
  allows,
  classifyLoadFailure,
  ExternalHandoff,
  externalTarget,
  file_name_for,
  unique,
} from './policy.ts'

const ADDRESS = 'https://library.example'

const dirs: string[] = []
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'library-policy-'))
  dirs.push(dir)
  return dir
}

/** What the system browser would have received, in order. */
function recorder() {
  const opened: string[] = []
  return { opened, open: (url: string) => void opened.push(url) }
}

test('the origin itself is the app', () => {
  assert.equal(allows('https://library.example/', ADDRESS), true)
  assert.equal(allows('https://library.example/reader?book=7', ADDRESS), true)
  assert.equal(allows('http://127.0.0.1:8787/', 'http://127.0.0.1:8787'), true)
  /* the saved address has no path, and the window always asks for one */
  assert.equal(allows('https://library.example', ADDRESS), true)
})

test('another origin is not', () => {
  assert.equal(allows('https://elsewhere.example/', ADDRESS), false)
  /* a prefix is not an origin */
  assert.equal(allows('https://library.example.evil/', ADDRESS), false)
  assert.equal(allows('https://library.example:8443/', ADDRESS), false)
  assert.equal(allows('http://library.example/', ADDRESS), false)
})

test('a chapter is not an origin', () => {
  assert.equal(allows('blob:https://library.example/1f2e', ADDRESS), true)
  assert.equal(allows('data:text/html,<p>x</p>', ADDRESS), true)
  assert.equal(allows('about:blank', ADDRESS), true)
})

test('a local file and a mail link are refused', () => {
  assert.equal(allows('file:///etc/passwd', ADDRESS), false)
  assert.equal(allows('mailto:owner@library.example', ADDRESS), false)
  assert.equal(allows('javascript:alert(1)', ADDRESS), false)
})

test('a navigation that is not a URL is refused', () => {
  /* the previous shell's webview handed the policy a parsed URL; this one is
     given a raw string, so "cannot be read" has to be an answer, not a throw */
  assert.equal(allows('not a url', ADDRESS), false)
  assert.equal(allows('', ADDRESS), false)
  /* and an address that is itself broken names no window to stay inside */
  assert.equal(allows('https://library.example/', 'not an address'), false)
})

test('a download keeps one component of the name it was given', () => {
  const download = '/home/owner/Downloads'
  /* joined by hand: `join()` would normalise the `..` away, and the name a
     `Content-Disposition` carries is appended, not resolved (Rust's `Path::join`) */
  const name = (suggested: string) => file_name_for(`${download}/${suggested}`, 'https://x/file')

  /* what the shell proposes is the directory it chose plus the server's name */
  assert.equal(name('kafka.epub'), 'kafka.epub')
  assert.equal(name('Murphy grammar.pdf'), 'Murphy grammar.pdf')
  /* a hostile `Content-Disposition` is a path only until it is a name */
  assert.equal(name('../../.config/autostart/x.desktop'), 'x.desktop')
  /* `..` has no file name, so the URL's last segment answers */
  assert.equal(name('..'), 'file')
  /* whitespace around a directory's own name does not make it a file name */
  assert.equal(file_name_for('/home/owner/Downloads/ .. ', 'https://x/file'), 'file')
  assert.equal(file_name_for('/home/owner/Downloads/ . ', 'https://x/'), 'download')
  /* the answer is one component on either platform: joined by the platform's
     own separator it lands in the directory it was given, not beside it */
  assert.equal(
    relative(download, join(download, file_name_for(' .. ', 'https://x/file'))),
    'file',
  )
  /* a path with no file name of its own: the URL's last segment answers */
  assert.equal(file_name_for('/', 'https://library.example/api/books/7/file'), 'file')
  /* nothing at all anywhere: the window still needs a name */
  assert.equal(file_name_for('/', 'https://library.example/'), 'download')
})

test('a control character does not survive into a file name', () => {
  assert.equal(file_name_for('/home/owner/Downloads/evil\u001b[31m.epub', 'https://x/y'), 'evil_[31m.epub')
})

test('only a link the system can open is a target', () => {
  assert.equal(externalTarget('https://elsewhere.example/path'), 'https://elsewhere.example/path')
  assert.equal(externalTarget('mailto:owner@library.example'), 'mailto:owner@library.example')
  assert.equal(externalTarget('file:///etc/passwd'), null)
  assert.equal(externalTarget('about:blank'), null)
  assert.equal(externalTarget('not a url'), null)
})

test('the same address is one browser launch inside the window', () => {
  const { opened, open } = recorder()
  const handoff = new ExternalHandoff(open, 3000)

  assert.equal(handoff.offer('https://elsewhere.example/', 1000), true)
  /* 2 999 ms later is still the same launch */
  assert.equal(handoff.offer('https://elsewhere.example/', 3999), false)
  /* the window closes and the reader may click again */
  assert.equal(handoff.offer('https://elsewhere.example/', 4000), true)

  assert.deepEqual(opened, ['https://elsewhere.example/', 'https://elsewhere.example/'])
})

test('a different address inside the window is a different link', () => {
  const { opened, open } = recorder()
  const handoff = new ExternalHandoff(open, 3000)

  assert.equal(handoff.offer('https://first.example/', 1000), true)
  /* one address is remembered, not a lockdown: another click still opens */
  assert.equal(handoff.offer('https://second.example/', 1200), true)
  /* …and the first one opens again, because the record moved on */
  assert.equal(handoff.offer('https://first.example/', 1400), true)

  assert.deepEqual(opened, [
    'https://first.example/',
    'https://second.example/',
    'https://first.example/',
  ])
})

test('a scheme the system browser cannot take is refused in silence', () => {
  const { opened, open } = recorder()
  const handoff = new ExternalHandoff(open, 3000)

  assert.equal(handoff.offer('file:///etc/passwd', 0), false)
  assert.equal(handoff.offer('javascript:alert(1)', 0), false)
  assert.equal(handoff.offer('data:text/html,<p>x</p>', 0), false)
  /* a mail link is a link, and the one non-http scheme that is handed over */
  assert.equal(handoff.offer('mailto:owner@library.example', 0), true)

  assert.deepEqual(opened, ['mailto:owner@library.example'])
})

test('a free name is taken, a busy one counts beside it', () => {
  const dir = tempDir()
  const preferred = join(dir, 'kafka.epub')

  assert.equal(unique(preferred), preferred)

  writeFileSync(preferred, '')
  assert.equal(unique(preferred), join(dir, 'kafka (1).epub'))

  writeFileSync(join(dir, 'kafka (1).epub'), '')
  assert.equal(unique(preferred), join(dir, 'kafka (2).epub'))

  /* the extension survives the count, and so does the rest of the stem */
  writeFileSync(join(dir, 'kafka (2).epub'), '')
  writeFileSync(join(dir, 'kafka.tar (1).gz'), '')
  writeFileSync(join(dir, 'kafka.tar.gz'), '')
  assert.equal(unique(join(dir, 'kafka.tar.gz')), join(dir, 'kafka.tar (2).gz'))

  /* a name with no extension is counted as a whole */
  writeFileSync(join(dir, 'notes'), '')
  assert.equal(unique(join(dir, 'notes')), join(dir, 'notes (1)'))
})

test('a dead address is classified as one that did not answer', () => {
  /* refused, unresolved, unreachable, timed out — and the relatives that
     mean the same thing at the other end of the same attempt */
  for (const code of [-102, -105, -109, -118, -101, -137]) {
    const failure = classifyLoadFailure(code, 'https://library.example/reader?book=7')
    assert.equal(failure.kind, 'unreachable', `code ${code}`)
    assert.equal(failure.code, code)
    /* the address is the origin, without the path the window asked for */
    assert.equal(failure.address, 'https://library.example')
    assert.equal(failure.title, 'That address did not answer')
  }
})

test('a certificate this machine refuses is classified as one', () => {
  /* Chromium reserves -200…-299 for certificate errors: a name mismatch
     (-200), a date outside validity (-201), an untrusted authority (-202),
     errors in the certificate itself (-203) and the relatives beyond them */
  for (const code of [-200, -201, -202, -203, -211, -214, -299]) {
    const failure = classifyLoadFailure(code, 'https://library.example/')
    assert.equal(failure.kind, 'certificate', `code ${code}`)
    assert.equal(failure.title, 'The certificate was refused')
  }
  /* either side of the range is a different failure */
  assert.equal(classifyLoadFailure(-199, ADDRESS).kind, 'failed')
  assert.equal(classifyLoadFailure(-300, ADDRESS).kind, 'failed')
})

test('anything else is the generic failure, and says so', () => {
  /* aborted, a TLS protocol error, a cache miss, no code at all, and a code
     nobody has enumerated: the setup window still comes back, but the
     sentence must not claim a cause the number does not carry */
  for (const code of [-3, -107, -404, 0, 999, -9999]) {
    const failure = classifyLoadFailure(code, 'https://library.example/')
    assert.equal(failure.kind, 'failed', `code ${code}`)
    assert.equal(failure.title, 'The library could not load')
  }
})

test('the three kinds carry three different sentences', () => {
  const titles = new Set([
    classifyLoadFailure(-102, ADDRESS).title,
    classifyLoadFailure(-202, ADDRESS).title,
    classifyLoadFailure(-404, ADDRESS).title,
  ])
  assert.equal(titles.size, 3)
  const messages = new Set([
    classifyLoadFailure(-102, ADDRESS).message,
    classifyLoadFailure(-202, ADDRESS).message,
    classifyLoadFailure(-404, ADDRESS).message,
  ])
  assert.equal(messages.size, 3)
})

test('the failing address is the classification’s origin, whatever the URL carried', () => {
  assert.equal(
    classifyLoadFailure(-118, 'http://127.0.0.1:8787/reader?book=7#top').address,
    'http://127.0.0.1:8787',
  )
  assert.equal(classifyLoadFailure(-105, ADDRESS).address, ADDRESS)
  /* no http(s) origin to reduce to: the raw string is all there is, and
     `windows.ts` never classifies one — it refuses a URL that is not the
     origin in force before this is called */
  assert.equal(classifyLoadFailure(-102, 'not a url').address, 'not a url')
})
