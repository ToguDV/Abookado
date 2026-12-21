/*
 * The address rules and the file, without a display.
 *
 * The table came across case for case from the shell this one replaced
 * (ADR-0051): those assertions were its acceptance criteria and they are the
 * acceptance criteria here, which is what made the swap reviewable. Every case
 * is a sentence the owner saw, so a "cleaner" rewrite is a regression.
 */

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import {
  CONFIG_FILE,
  OriginError,
  load,
  parseOrigin,
  resolve,
  save,
  type Origin,
  type Resolution,
} from './config.ts'
import { composeAddress, splitAddress } from '../shared/serverAddress.ts'

/** A fresh directory, removed when the test that asked for it is done. */
async function tempDir(t: TestContext): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'abookado-desktop-config-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function origin(raw: string): Origin {
  try {
    return parseOrigin(raw)
  } catch (error) {
    throw new Error(`${JSON.stringify(raw)} should parse: ${String(error)}`)
  }
}

function refusal(raw: string): OriginError {
  try {
    parseOrigin(raw)
  } catch (error) {
    assert.ok(error instanceof OriginError, `${JSON.stringify(raw)} must be an OriginError`)
    return error
  }
  assert.fail(`${JSON.stringify(raw)} must be refused`)
}

test('normalises_what_an_owner_types', () => {
  const cases: [string, string][] = [
    ['https://library.example', 'https://library.example'],
    ['  https://library.example  ', 'https://library.example'],
    ['library.example', 'https://library.example'],
    ['https://library.example/', 'https://library.example'],
    ['https://Library.Example', 'https://library.example'],
    /* the default port is not part of an origin */
    ['https://library.example:443', 'https://library.example'],
    ['http://library.example:80', 'http://library.example'],
    /* a LAN box keeps its port, and IPv6 keeps its brackets */
    ['http://192.168.1.10:8787', 'http://192.168.1.10:8787'],
    ['http://[::1]:8787', 'http://[::1]:8787'],
    /* a trailing dot is the same name, and a different string */
    ['https://library.example.', 'https://library.example'],
    /* a host that lost its scheme also parses, as the scheme `localhost`:
    the numeric path is what tells the two apart */
    ['localhost:8787', 'https://localhost:8787'],
    ['192.168.1.10:8787', 'https://192.168.1.10:8787'],
  ]

  for (const [raw, expected] of cases) {
    assert.equal(origin(raw).address, expected, raw)
  }

  /* the two fields a window and a title need, beside the stored address */
  const lan = origin('http://192.168.1.10:8787')
  assert.equal(lan.href, 'http://192.168.1.10:8787/')
  assert.equal(lan.hostname, '192.168.1.10')
  assert.equal(origin('https://Library.Example').hostname, 'library.example')
})

test('refuses_what_is_not_an_origin', () => {
  assert.deepEqual(refusal('').reason, { kind: 'empty' })
  assert.deepEqual(refusal('   ').reason, { kind: 'empty' })
  assert.deepEqual(refusal('not a url').reason, { kind: 'unparsable' })
  assert.deepEqual(refusal('https://').reason, { kind: 'unparsable' })
  assert.deepEqual(refusal('javascript:alert(1)').reason, {
    kind: 'unsupported-scheme',
    scheme: 'javascript',
  })
  assert.deepEqual(refusal('file:///etc/passwd').reason, {
    kind: 'unsupported-scheme',
    scheme: 'file',
  })
  assert.deepEqual(refusal('mailto:owner@library.example').reason, {
    kind: 'unsupported-scheme',
    scheme: 'mailto',
  })
  /* a scheme followed by only digits is still a scheme: the token before the
  colon has to look like a host to be read as a lost `https://` */
  assert.deepEqual(refusal('mailto:1234').reason, {
    kind: 'unsupported-scheme',
    scheme: 'mailto',
  })
  assert.deepEqual(refusal('nas:8787').reason, { kind: 'unsupported-scheme', scheme: 'nas' })
  /* …so a bare single-label name is written with its scheme */
  assert.equal(origin('http://nas:8787').address, 'http://nas:8787')
  assert.equal(origin('my.host:8787').address, 'https://my.host:8787')
  assert.deepEqual(refusal('data:text/html,<h1>hi</h1>').reason, {
    kind: 'unsupported-scheme',
    scheme: 'data',
  })
  assert.deepEqual(refusal('https://owner:secret@library.example').reason, {
    kind: 'credentials',
  })
  assert.deepEqual(refusal('https://library.example/?q=1').reason, { kind: 'query' })
  assert.deepEqual(refusal('https://library.example/#top').reason, { kind: 'fragment' })
  assert.deepEqual(refusal('https://library.example/library').reason, {
    kind: 'sub-path',
    path: '/library',
  })
})

test('every_refusal_has_a_sentence', () => {
  for (const raw of [
    '',
    'not a url',
    'ftp://library.example',
    'https://owner:secret@library.example',
    'https://library.example/?q=1',
    'https://library.example/#top',
    'https://library.example/library',
  ]) {
    const message = refusal(raw).message()
    assert.ok(message.length > 20, `${JSON.stringify(raw)} → ${JSON.stringify(message)}`)
    assert.ok(message.endsWith('.'), `${JSON.stringify(raw)} → ${JSON.stringify(message)}`)
  }

  /* the sentences are UI copy, so the interpolated ones are checked whole: a
     lost quote mark or a dropped colon is a visible typo, not a refactor */
  assert.equal(
    refusal('ftp://library.example').message(),
    "Only http and https open a library; “ftp:” cannot. Point the app at the server's own address.",
  )
  assert.equal(
    refusal('https://library.example/library').message(),
    'The library has to be served at the root of its address: “/library” is a sub-path. Point at the domain, not at a folder.',
  )
})

test('a_saved_address_round_trips', async (t) => {
  const dir = await tempDir(t)
  const path = join(dir, 'nested', CONFIG_FILE)
  const parsed = parseOrigin('http://192.168.1.10:8787')

  await save(path, parsed)
  assert.deepEqual(load(path), parsed)
  /* the staged file is renamed, not left behind */
  await assert.rejects(() => stat(`${path}.tmp`))

  /* the parent of a config path that did not exist yet is created, and the
     file is JSON a human can read and fix by hand */
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), {
    version: 1,
    server: 'http://192.168.1.10:8787',
  })
})

test('a_broken_file_is_no_answer', async (t) => {
  const dir = await tempDir(t)

  const missing = join(dir, 'absent.json')
  assert.equal(load(missing), null)

  const junk = join(dir, 'junk.json')
  await writeFile(junk, 'not json')
  assert.equal(load(junk), null)

  /* a version this build does not read stays untouched */
  const future = join(dir, 'future.json')
  await writeFile(future, JSON.stringify({ version: 99, server: 'https://library.example' }))
  assert.equal(load(future), null)

  /* the file is a boundary: it can be edited by hand, so it is validated */
  const hostile = join(dir, 'hostile.json')
  await writeFile(hostile, JSON.stringify({ version: 1, server: 'javascript:alert(1)' }))
  assert.equal(load(hostile), null)

  /* a shape this build cannot read is the same non-answer, not a throw */
  const shapeless = join(dir, 'shapeless.json')
  await writeFile(shapeless, JSON.stringify({ server: 'https://library.example' }))
  assert.equal(load(shapeless), null)
})

test('the_environment_wins_over_the_file', async (t) => {
  const dir = await tempDir(t)
  const path = join(dir, CONFIG_FILE)
  await save(path, parseOrigin('https://saved.example'))

  const override = resolve('https://override.example', path)
  assert.equal(override.kind, 'ready')
  if (override.kind !== 'ready') return
  assert.equal(override.origin.address, 'https://override.example')
  assert.equal(override.source, 'environment')

  /* an empty override is not an override */
  const blank = resolve('   ', path)
  assert.equal(blank.kind, 'ready')
  if (blank.kind !== 'ready') return
  assert.equal(blank.origin.address, 'https://saved.example')
  assert.equal(blank.source, 'saved')
})

test('an_invalid_override_does_not_fall_back_silently', async (t) => {
  const dir = await tempDir(t)
  const path = join(dir, CONFIG_FILE)
  await save(path, parseOrigin('https://saved.example'))

  const resolution: Resolution = resolve('javascript:alert(1)', path)
  assert.equal(resolution.kind, 'invalid-override')
  if (resolution.kind !== 'invalid-override') return
  assert.ok(resolution.message.includes('http and https'), resolution.message)
})

test('nothing_saved_and_no_override_is_missing', async (t) => {
  const dir = await tempDir(t)
  assert.deepEqual(resolve(undefined, join(dir, CONFIG_FILE)), { kind: 'missing' })
})

test('the_setup_window_splits_a_saved_address_into_a_host_and_a_port', () => {
  /* the shell stores the canonical origin, so the split shows the port that
     will actually be dialled — not the one somebody typed (ADR-0069) */
  assert.deepEqual(splitAddress(origin('http://192.168.1.10:8080').address), {
    host: 'http://192.168.1.10',
    port: '8080',
  })
  assert.deepEqual(splitAddress(origin('https://library.example').address), {
    host: 'https://library.example',
    port: '',
  })
  /* https': default port is not part of an origin, so it is not a field */
  assert.deepEqual(splitAddress(origin('https://library.example:443').address), {
    host: 'https://library.example',
    port: '',
  })
})

test('the_two_fields_compose_into_the_origin_the_shell_parses', () => {
  /* a bare domain still completes to https, as the single field always did */
  assert.equal(parseOrigin(composeAddress('library.example', '', 'https')).address, 'https://library.example')

  /* a port in its own field is not the `host:port` ambiguity: a single-label
     LAN name keeps working, with its scheme made explicit */
  assert.equal(parseOrigin(composeAddress('nas', '8080', 'https')).address, 'https://nas:8080')
  assert.equal(parseOrigin(composeAddress('http://192.168.1.10', '9000', 'https')).address, 'http://192.168.1.10:9000')

  /* an address that already named a port is not doubled */
  assert.equal(parseOrigin(composeAddress('https://library.example:8443', '', 'https')).address, 'https://library.example:8443')

  /* and the round trip the window does when it opens on a saved server */
  const saved = origin('http://192.168.1.10:8787')
  const parts = splitAddress(saved.address)
  assert.equal(composeAddress(parts.host, parts.port, 'https'), saved.address)
})

test('a_port_the_field_cannot_mean_gets_the_port_sentence', () => {
  for (const raw of [
    'https://library.example:70000',
    'http://library.example:0',
    'https://library.example:0',
    'library.example:999999',
    'library.example:70000',
    '192.168.1.10:70000',
    '192.168.1.10:999999',
    '127.0.0.1:70000',
    '[::1]:70000',
  ]) {
    assert.equal(refusal(raw).reason.kind, 'port', raw)
    assert.equal(refusal(raw).message(), 'A port has to be a number between 1 and 65535.')
  }
})
