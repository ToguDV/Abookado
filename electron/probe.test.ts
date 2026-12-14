/*
 * The probe, against real servers.
 *
 * `fetch` has opinions the Rust client did not — how a redirect surfaces, what
 * an abort looks like, whether a `User-Agent` may be set at all — so each of
 * these starts a `node:http` server on a port the kernel picks and asks it the
 * way the setup screen will. Nothing leaves 127.0.0.1: a test suite that
 * depends on a name resolving is a test suite that fails on a train.
 */

import assert from 'node:assert/strict'
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { parseOrigin } from './config.ts'
import { MAX_HEALTH_BYTES, probeServer } from './probe.ts'

type Handler = (request: IncomingMessage, response: ServerResponse) => void

/**
 * One server for the length of one test, closed even when an assertion throws:
 * a listener left behind keeps the test process alive after the last test has
 * finished, which reads as a hang rather than a failure.
 */
async function withServer<T>(handler: Handler, run: (base: string) => Promise<T>): Promise<T> {
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  try {
    return await run(`http://127.0.0.1:${port}`)
  } finally {
    /* a probe that timed out leaves its socket open on this side; the close
     * callback only fires once those are gone */
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

/** A 200 with a JSON body, written as the server would. */
function json(body: string): Handler {
  return (_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(body)
  }
}

test('a library that answers is reachable', async () => {
  let seen: IncomingHttpHeaders = {}
  await withServer(
    (request, response) => {
      seen = request.headers
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end('{"ok":true}')
    },
    async (base) => {
      assert.deepEqual(await probeServer(base), {
        url: base,
        reachable: true,
        status: 200,
        message: 'The library answered.',
      })
    },
  )
  /* the health route is asked for JSON and identifies the client, so a server
   * can tell the shell from a browser tab in its own log */
  assert.equal(seen.accept, 'application/json')
  assert.equal(seen['user-agent'], 'AbookadoDesktop/0.1.0')
})

test('the version in the user agent is the shell’s, not a constant', async () => {
  let seen: IncomingHttpHeaders = {}
  await withServer(
    (request, response) => {
      seen = request.headers
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end('{"ok":true}')
    },
    (base) => probeServer(base, '9.9.9'),
  )
  assert.equal(seen['user-agent'], 'AbookadoDesktop/9.9.9')
})

test('a redirect is reported with the address it sends you to', async () => {
  await withServer(
    (_request, response) => {
      response.writeHead(302, { location: 'https://elsewhere.example' })
      response.end()
    },
    async (base) => {
      assert.deepEqual(await probeServer(base), {
        url: base,
        reachable: false,
        status: 302,
        message: 'It answers with a redirect to https://elsewhere.example. Use that address instead.',
      })
    },
  )
})

test('a redirect with no Location still has a sentence', async () => {
  await withServer(
    (_request, response) => {
      /* a 302 without `Location` is a legal answer and a useless one: the
       * message must not claim an address it never read */
      response.writeHead(302)
      response.end()
    },
    async (base) => {
      assert.deepEqual(await probeServer(base), {
        url: base,
        reachable: false,
        status: 302,
        message: 'It answers with a redirect. Use the address it sends you to.',
      })
    },
  )
})

test('a server that is not a library is refused by its status', async () => {
  await withServer(
    (_request, response) => {
      response.writeHead(404, { 'content-type': 'text/html' })
      response.end('<h1>Not found</h1>')
    },
    async (base) => {
      assert.deepEqual(await probeServer(base), {
        url: base,
        reachable: false,
        status: 404,
        message:
          'The server answered 404. A library answers /api/health, so this address is not one.',
      })
    },
  )
})

test('a health route that does not say ok is another server', async () => {
  await withServer(json('{"ok":false}'), async (base) => {
    assert.deepEqual(await probeServer(base), {
      url: base,
      reachable: false,
      status: 200,
      message:
        "Something answered, but not the library's health check. This address is another server.",
    })
  })
})

test('an answer that is not JSON is another server', async () => {
  await withServer(
    (_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html' })
      response.end('<h1>Hello</h1>')
    },
    async (base) => {
      assert.deepEqual(await probeServer(base), {
        url: base,
        reachable: false,
        status: 200,
        message:
          "Something answered, but not the library's health check. This address is another server.",
      })
    },
  )
})

test('a body past the ceiling is not a health check', async () => {
  /* a valid prefix, so the only thing refusing it is the size: this is the
   * shape of a server streaming something large at a process that must not
   * hold it */
  const padding = 'x'.repeat(MAX_HEALTH_BYTES)
  await withServer(json(`{"ok":true,"pad":"${padding}"}`), async (base) => {
    assert.deepEqual(await probeServer(base), {
      url: base,
      reachable: false,
      status: 200,
      message: 'It answered with more than a health check. This address is another server.',
    })
  })
})

test('a body of exactly the ceiling is read', async () => {
  const head = '{"ok":true,"pad":"'
  const tail = '"}'
  const body = `${head}${'x'.repeat(MAX_HEALTH_BYTES - head.length - tail.length)}${tail}`
  assert.equal(Buffer.byteLength(body), MAX_HEALTH_BYTES)
  await withServer(json(body), async (base) => {
    assert.deepEqual(await probeServer(base), {
      url: base,
      reachable: true,
      status: 200,
      message: 'The library answered.',
    })
  })
})

test('an address nothing listens on is unreachable, with no status', async () => {
  /* bind then close, so the port is the kernel's choice and certainly free */
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  await new Promise<void>((resolve) => server.close(() => resolve()))

  assert.deepEqual(await probeServer(`http://127.0.0.1:${port}`), {
    url: `http://127.0.0.1:${port}`,
    reachable: false,
    status: null,
    message: 'Could not reach that address — check the host, the port and the certificate.',
  })
})

test('a server that never answers times out', { timeout: 20_000 }, async () => {
  await withServer(
    () => {
      /* no write, no end: the request is accepted and then held, which is what
       * a box that is overloaded or half-up looks like */
    },
    async (base) => {
      assert.deepEqual(await probeServer(base), {
        url: base,
        reachable: false,
        status: null,
        message: 'The server did not answer within 6 seconds.',
      })
    },
  )
})

test('a refused address throws the sentence instead of answering', async () => {
  /* `parseOrigin` owns the wording; this asserts the mirroring (the Rust
   * `Err`), not a second copy of the copy — a duplicated sentence drifts */
  const refusal = refusalOf('https://library.example/library')
  await assert.rejects(probeServer('https://library.example/library'), (error: Error) => {
    assert.equal(error.message, refusal)
    return true
  })
})

test('an empty address is refused before any request', async () => {
  await assert.rejects(probeServer('   '), (error: Error) => {
    assert.equal(
      error.message,
      'Enter the address of your library, for example https://library.example, and try again.',
    )
    return true
  })
})

function refusalOf(raw: string): string {
  try {
    parseOrigin(raw)
  } catch (error) {
    return (error as { message(): string }).message()
  }
  throw new assert.AssertionError({ message: `${raw} should have been refused` })
}
