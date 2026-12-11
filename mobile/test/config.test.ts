/// <reference types="node" />
import assert from 'node:assert/strict'
import test from 'node:test'
import { BaseUrlError, DEFAULT_HTTP_PORT, normalizeBaseUrl, validateBaseUrl } from '../lib/config.ts'

test('a bare LAN address becomes http on the API port', () => {
  assert.equal(normalizeBaseUrl('192.168.1.10'), `http://192.168.1.10:${DEFAULT_HTTP_PORT}`)
  assert.equal(normalizeBaseUrl('library.lan'), `http://library.lan:${DEFAULT_HTTP_PORT}`)
  assert.equal(normalizeBaseUrl('http://library.lan'), `http://library.lan:${DEFAULT_HTTP_PORT}`)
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
