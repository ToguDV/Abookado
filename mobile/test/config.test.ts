/// <reference types="node" />
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BaseUrlError,
  DEFAULT_HTTP_PORT,
  composeAddress,
  normalizeBaseUrl,
  splitAddress,
  validateBaseUrl,
} from '../lib/config.ts'

test('a bare LAN address becomes http on the API port', () => {
  /* no scheme written: the LAN box behind the router, which is this API */
  assert.equal(normalizeBaseUrl('192.168.1.10'), `http://192.168.1.10:${DEFAULT_HTTP_PORT}`)
  assert.equal(normalizeBaseUrl('library.lan'), `http://library.lan:${DEFAULT_HTTP_PORT}`)
})

test('a scheme that was written keeps its own port', () => {
  /* http:// is 80, not the API's 8787: a VPN or a proxy told us the scheme
     (ADR-0049, amended by ADR-0070) */
  assert.equal(normalizeBaseUrl('http://library.lan'), 'http://library.lan')
  assert.equal(normalizeBaseUrl('http://library.vpn'), 'http://library.vpn')
  assert.equal(normalizeBaseUrl('https://library.vpn'), 'https://library.vpn')
  /* and a port written beside the scheme still wins over both */
  assert.equal(normalizeBaseUrl('http://library.vpn:8080'), 'http://library.vpn:8080')
})

test('an explicit port is kept, whatever the scheme', () => {
  assert.equal(normalizeBaseUrl('library.example:9000'), 'http://library.example:9000')
  assert.equal(normalizeBaseUrl('https://library.example:8443'), 'https://library.example:8443')
})

test('https keeps 443, because a proxy in front of the VPS is the other deployment', () => {
  assert.equal(normalizeBaseUrl('https://library.example'), 'https://library.example')
})

test('surrounding space, a trailing slash and a trailing dot are normalized away', () => {
  assert.equal(normalizeBaseUrl('  10.0.0.5:8787/  '), 'http://10.0.0.5:8787')
  assert.equal(normalizeBaseUrl('library.example.'), `http://library.example:${DEFAULT_HTTP_PORT}`)
})

test('the validated address carries the href and the hostname the UI prints', () => {
  const result = validateBaseUrl('https://library.example')

  if ('error' in result) assert.fail(result.error.messageFor())
  assert.equal(result.server.address, 'https://library.example')
  assert.equal(result.server.href, 'https://library.example/')
  assert.equal(result.server.hostname, 'library.example')
})

test('empty, spaced, sub-pathed and credentialed addresses are refused', () => {
  assert.throws(() => normalizeBaseUrl(''), (error: unknown) => error instanceof BaseUrlError && error.reason === 'empty')
  assert.throws(() => normalizeBaseUrl('two words'), (error: unknown) => error instanceof BaseUrlError && error.reason === 'spaces')
  assert.throws(() => normalizeBaseUrl('http://host:8787/library'), (error: unknown) => error instanceof BaseUrlError && error.reason === 'sub-path')
  assert.throws(() => normalizeBaseUrl('http://user:secret@host:8787'), (error: unknown) => error instanceof BaseUrlError && error.reason === 'credentials')
  assert.throws(() => normalizeBaseUrl('http://host:8787/?page=2'), (error: unknown) => error instanceof BaseUrlError && error.reason === 'query')
  assert.throws(() => normalizeBaseUrl('http://host:8787/#top'), (error: unknown) => error instanceof BaseUrlError && error.reason === 'fragment')
})

test('only http and https are addresses a library can live at', () => {
  assert.throws(() => normalizeBaseUrl('ftp://host'), (error: unknown) => error instanceof BaseUrlError && error.reason === 'unsupported-scheme')
  assert.throws(() => normalizeBaseUrl('file:///sdcard/books'), (error: unknown) => error instanceof BaseUrlError && error.reason === 'unsupported-scheme')
  assert.throws(() => normalizeBaseUrl('javascript:alert(1)'), (error: unknown) => error instanceof BaseUrlError && error.reason === 'unsupported-scheme')
})

test('a port outside 1–65535 is refused with its own sentence', () => {
  const result = validateBaseUrl('192.168.1.10:0')

  if ('server' in result) assert.fail('a port of 0 is not an address')
  assert.equal(result.error.reason, 'port')
  assert.match(result.error.messageFor(), /1 and 65535/)
})

test('the refusal carries the sentence a form shows', () => {
  const result = validateBaseUrl('http://host:8787/books')

  if ('server' in result) assert.fail('a sub-path is not an address')
  assert.equal(result.error.reason, 'sub-path')
  assert.match(result.error.messageFor(), /root of its address/)
})

test('the form splits a saved address into a host and a port', () => {
  const saved = splitAddress('192.168.1.10:8787')
  assert.deepEqual(saved, { host: 'http://192.168.1.10', port: '8787' })

  /* an https address with no written port has nothing to show, and composing
     it back must not invent one */
  assert.deepEqual(splitAddress('https://library.example'), {
    host: 'https://library.example',
    port: '',
  })
  /* the default port of the scheme is not part of an origin, so it is not a
     field either */
  assert.deepEqual(splitAddress('https://library.example:443'), {
    host: 'https://library.example',
    port: '',
  })
})

test('the two fields compose into the one address the rules see', () => {
  /* a port typed in its own field beats any default */
  assert.equal(composeAddress('192.168.1.10', '8080'), 'http://192.168.1.10:8080')
  assert.equal(normalizeBaseUrl(composeAddress('192.168.1.10', '8080')), 'http://192.168.1.10:8080')

  /* empty means the host decides: bare gets the API port, a written scheme
     keeps its own */
  assert.equal(normalizeBaseUrl(composeAddress('192.168.1.10', '')), `http://192.168.1.10:${DEFAULT_HTTP_PORT}`)
  assert.equal(normalizeBaseUrl(composeAddress('http://library.vpn', '')), 'http://library.vpn')
  assert.equal(normalizeBaseUrl(composeAddress('https://library.example', '')), 'https://library.example')
  assert.equal(normalizeBaseUrl(composeAddress('https://library.example', '8443')), 'https://library.example:8443')

  /* a host that already names its port is not doubled */
  assert.equal(normalizeBaseUrl(composeAddress('192.168.1.10:9000', '')), 'http://192.168.1.10:9000')

  /* the round trip the setup form does when it opens on a saved server */
  const saved = normalizeBaseUrl('192.168.1.10:8787')
  const parts = splitAddress(saved)
  assert.equal(composeAddress(parts.host, parts.port), saved)
})

test('a port the field cannot mean is refused by the same sentence', () => {
  const outOfRange = validateBaseUrl(composeAddress('192.168.1.10', '70000'))
  if ('server' in outOfRange) assert.fail('70000 is not a port')
  assert.equal(outOfRange.error.reason, 'port')

  const notNumeric = validateBaseUrl(composeAddress('192.168.1.10', 'abc'))
  if ('server' in notNumeric) assert.fail('abc is not a port')
  assert.equal(notNumeric.error.reason, 'unparsable')
})
