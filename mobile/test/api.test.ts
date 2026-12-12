/// <reference types="node" />
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ApiClient,
  ApiError,
  COVER_WIDTHS,
  libraryErrorMessage,
  probeServer,
  signInErrorMessage,
} from '../lib/api.ts'

const BASE_URL = 'http://192.168.1.10:8787'

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

test('a 401 on a token request is an ApiError and signs the app out once', async () => {
  let refusals = 0
  const client = new ApiClient({
    baseUrl: BASE_URL,
    token: 'ldt_test',
    fetch: async () => json({ error: 'unauthorized' }, 401),
    onUnauthorized: () => {
      refusals += 1
    },
  })

  await assert.rejects(
    client.listBooks(),
    (error: unknown) => error instanceof ApiError && error.status === 401 && error.code === 'unauthorized',
  )

  /* a second call must not queue another sign-out */
  await assert.rejects(client.listBooks())
  assert.equal(refusals, 1)
})

test('a 401 on the sign-in request is the password, not the session', async () => {
  let refusals = 0
  const client = new ApiClient({
    baseUrl: BASE_URL,
    /* no token: somebody is asking for one */
    fetch: async () => json({ error: 'invalid_credentials' }, 401),
    onUnauthorized: () => {
      refusals += 1
    },
  })

  await assert.rejects(
    client.createDevice({ username: 'owner', password: 'wrong' }),
    (error: unknown) => error instanceof ApiError && error.code === 'invalid_credentials',
  )
  assert.equal(refusals, 0)
})

test('a refused connection is a network error with status 0', async () => {
  const client = new ApiClient({
    baseUrl: BASE_URL,
    token: 'ldt_test',
    fetch: async () => {
      throw new Error('ECONNREFUSED')
    },
  })

  await assert.rejects(
    client.getBook(7),
    (error: unknown) => error instanceof ApiError && error.status === 0 && error.code === 'network_error',
  )
  assert.match(signInErrorMessage(new ApiError(0, 'network_error')), /Cannot reach the library server/)
})

test('a request that never answers times out as a network error', async () => {
  const client = new ApiClient({
    baseUrl: BASE_URL,
    token: 'ldt_test',
    timeoutMs: 10,
    fetch: (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      }),
  })

  await assert.rejects(
    client.getBook(1),
    (error: unknown) => error instanceof ApiError && error.status === 0 && error.code === 'network_error',
  )
})

test('a 429 carries its retry-after, from the body or the header', async () => {
  const client = new ApiClient({
    baseUrl: BASE_URL,
    fetch: async () => json({ error: 'too_many_attempts' }, 429, { 'retry-after': '120' }),
  })

  await assert.rejects(
    client.createDevice({ username: 'owner', password: 'guess' }),
    (error: unknown) => error instanceof ApiError && error.retryAfter === 120,
  )
  assert.match(signInErrorMessage(new ApiError(429, 'too_many_attempts', 120)), /about 2 minutes/)
})

test('a server from before device tokens answers 404, and the form says to update it', () => {
  const message = signInErrorMessage(new ApiError(404, 'not_found'))

  assert.match(message, /too old/)
  assert.equal(libraryErrorMessage(new ApiError(401, 'unauthorized')), 'Your session ended. Sign in again.')
})

test('the mint posts the credential and returns the token once', async () => {
  const requests: { url: string; init?: RequestInit }[] = []
  const client = new ApiClient({
    baseUrl: BASE_URL,
    fetch: async (url, init) => {
      requests.push({ url, init })
      return json({ token: 'ldt_new', device: { id: 'd1', label: 'Pixel', createdAt: 1, expiresAt: 2 } }, 201)
    },
  })

  const minted = await client.createDevice({ username: 'owner', password: 'secret', label: 'Pixel' })

  assert.equal(minted.token, 'ldt_new')
  assert.equal(requests[0]?.url, `${BASE_URL}/api/auth/device`)
  assert.equal(requests[0]?.init?.method, 'POST')
  assert.deepEqual(JSON.parse(String(requests[0]?.init?.body)), {
    username: 'owner',
    password: 'secret',
    label: 'Pixel',
  })
  const headers = requests[0]?.init?.headers as Record<string, string>
  assert.equal(headers.authorization, undefined)
})

test('a request carries the bearer token and the catalogue query', async () => {
  const requests: { url: string; init?: RequestInit }[] = []
  const client = new ApiClient({
    baseUrl: BASE_URL,
    token: 'ldt_test',
    fetch: async (url, init) => {
      requests.push({ url, init })
      return json({ books: [], nextCursor: null, total: 0, totalBytes: 0, genres: [] })
    },
  })

  const page = await client.listBooks({ q: 'dune', cursor: 'abc', limit: 20 })

  assert.equal(page.total, 0)
  assert.equal(requests[0]?.url, `${BASE_URL}/api/books?q=dune&limit=20&cursor=abc`)
  const headers = requests[0]?.init?.headers as Record<string, string>
  assert.equal(headers.authorization, 'Bearer ldt_test')
})

test('a delete answers 204 and turns into undefined, not a parse error', async () => {
  const client = new ApiClient({
    baseUrl: BASE_URL,
    token: 'ldt_test',
    fetch: async () => new Response(null, { status: 204 }),
  })

  await assert.doesNotReject(client.revokeDevice('device-id'))
})

test('the annotation list walks its pages and keeps one row per id', async () => {
  const annotation = (id: string) => ({
    id,
    bookId: 1,
    kind: 'highlight',
    cfi: 'epubcfi(/6/2)',
    excerpt: null,
    note: null,
    color: 'moss',
    createdAt: 1,
    updatedAt: 1,
  })

  const client = new ApiClient({
    baseUrl: BASE_URL,
    token: 'ldt_test',
    fetch: async (url) => {
      if (url.includes('cursor=next')) {
        return json({ annotations: [annotation('b'), annotation('a')], nextCursor: null })
      }
      return json({ annotations: [annotation('a')], nextCursor: 'next' })
    },
  })

  const annotations = await client.listAnnotations(3)

  assert.deepEqual(
    annotations.map((entry) => entry.id),
    ['a', 'b'],
  )
})

test('a note edit carries its capture and the row version it was read from', async () => {
  const requests: { url: string; init?: RequestInit }[] = []
  const row = {
    id: 'a1',
    bookId: 1,
    kind: 'note',
    cfi: 'locator-1',
    excerpt: null,
    note: 'kept on the other device',
    color: 'moss',
    createdAt: 1,
    updatedAt: 900,
  }
  const client = new ApiClient({
    baseUrl: BASE_URL,
    token: 'ldt_test',
    fetch: async (url, init) => {
      requests.push({ url, init })
      return json({ annotation: row, applied: false })
    },
  })

  /* The phone sends the base its editor was opened with (`updatedAt`) beside
   * the capture it saved at, and takes `applied: false` as the answer rather
   * than as a failure (ADR-0078). */
  const result = await client.updateAnnotation(1, 'a1', {
    note: 'typed here',
    updatedAt: 1_200,
    baseUpdatedAt: 800,
  })

  assert.equal(requests[0]?.url, `${BASE_URL}/api/books/1/annotations/a1`)
  assert.equal(requests[0]?.init?.method, 'PATCH')
  assert.deepEqual(JSON.parse(String(requests[0]?.init?.body)), {
    note: 'typed here',
    updatedAt: 1_200,
    baseUpdatedAt: 800,
  })
  assert.equal(result.applied, false)
  assert.deepEqual(result.annotation, row)

  /* a server from before the guard answers without the flag: the write landed */
  const older = new ApiClient({
    baseUrl: BASE_URL,
    token: 'ldt_test',
    fetch: async () => json({ annotation: row }),
  })
  assert.equal((await older.updateAnnotation(1, 'a1', { note: 'x', updatedAt: 1_200 })).applied, true)
})

test('the cover ladder comes from shared/books.ts, and the URL carries the rung', () => {
  assert.deepEqual([...COVER_WIDTHS], [128, 192, 320, 448])

  const client = new ApiClient({ baseUrl: BASE_URL, token: 'ldt_test' })

  assert.equal(client.coverUrl(4, 7, 192), `${BASE_URL}/api/books/4/cover?v=7&w=192`)
  assert.equal(client.coverUrl(4), `${BASE_URL}/api/books/4/cover?v=0`)
  assert.equal(client.fileUrl(4), `${BASE_URL}/api/books/4/file`)
  assert.equal(client.fileHeaders().authorization, 'Bearer ldt_test')
})

test('the probe answers null when a library says it is healthy', async () => {
  let asked = ''
  const sentence = await probeServer(BASE_URL, async (url) => {
    asked = url
    return json({ ok: true })
  })

  assert.equal(sentence, null)
  assert.equal(asked, `${BASE_URL}/api/health`, 'the one route that needs no token')
})

test('the probe names the address when nothing answers there', async () => {
  /* a closed port, a wrong host and a dead box are one answer for a form */
  const sentence = await probeServer(BASE_URL, async () => {
    throw new Error('ECONNREFUSED')
  })

  assert.match(sentence ?? '', /Nothing answered at http:\/\/192\.168\.1\.10:8787/)
  assert.match(sentence ?? '', /port/)
})

test('a server that answers but is not a library says so', async () => {
  const sentence = await probeServer(BASE_URL, async () => json({ error: 'not_found' }, 404))

  assert.match(sentence ?? '', /not a library \(HTTP 404\)/)
})

test('a library that answers unhealthy is not a green light', async () => {
  const sentence = await probeServer(BASE_URL, async () => json({ ok: false }))

  assert.match(sentence ?? '', /not ready/)
})

test('the probe never carries a token: it runs before there is one', async () => {
  let seen: RequestInit | undefined
  await probeServer(BASE_URL, async (_url, init) => {
    seen = init
    return json({ ok: true })
  })

  const headers = (seen?.headers ?? {}) as Record<string, string>
  assert.equal('authorization' in headers, false)
})
