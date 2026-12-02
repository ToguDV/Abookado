#!/usr/bin/env node
/**
 * Load generator for the containerised library.
 *
 * Plain node:http, keep-alive, fixed wall-clock duration, per-client loops.
 * Prints throughput and latency percentiles, and appends one JSON line per run
 * to perf/results/<run>.jsonl (git-ignored) so a comparison survives the terminal.
 *
 *   node perf/load.mjs --base http://127.0.0.1:8787 --scenario shelf \
 *     --clients 16 --seconds 20 --label "512m/1cpu" --user owner --password ...
 */
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { dirname, resolve } from 'node:path'

/* ------------------------------------------------------------------ args -- */

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce((pairs, value, index, all) => {
      if (value.startsWith('--')) pairs.push([value.slice(2), all[index + 1]])
      return pairs
    }, []),
)

const base = new URL(args.base ?? 'http://127.0.0.1:8787')
const scenarioName = args.scenario ?? 'shelf'
const clients = Number(args.clients ?? 8)
const seconds = Number(args.seconds ?? 15)
const warmupSeconds = Number(args.warmup ?? 2)
const label = args.label ?? 'unlabelled'
const user = args.user ?? 'owner'
const password = args.password ?? 'loadtest-password'
const outDir = resolve(import.meta.dirname, 'results')

const transport = base.protocol === 'https:' ? https : http
const agent = new transport.Agent({ keepAlive: true, maxSockets: clients, maxFreeSockets: clients })

/* ------------------------------------------------------------- transport -- */

let cookie = ''

function request(method, path, { headers = {}, body, keepBytes = false } = {}) {
  return new Promise((resolvePromise, reject) => {
    const started = process.hrtime.bigint()
    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body))

    const req = transport.request(
      {
        host: base.hostname,
        port: base.port,
        method,
        path,
        agent,
        headers: {
          ...(cookie ? { cookie } : {}),
          ...(payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}),
          accept: '*/*',
          'accept-encoding': args.gzip ? 'gzip, deflate' : 'identity',
          ...headers,
        },
      },
      (res) => {
        const setCookie = res.headers['set-cookie']
        if (setCookie) cookie = setCookie.map((value) => value.split(';')[0]).join('; ')

        let bytes = 0
        const sink = keepBytes ? [] : null
        res.on('data', (chunk) => {
          bytes += chunk.length
          if (sink) sink.push(chunk)
        })
        res.on('end', () => {
          const latencyMs = Number(process.hrtime.bigint() - started) / 1e6
          resolvePromise({
            status: res.statusCode,
            bytes,
            latencyMs,
            body: sink ? Buffer.concat(sink).toString('utf8') : '',
          })
        })
        res.on('error', reject)
      },
    )

    req.setTimeout(30_000, () => req.destroy(new Error('timeout')))
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}

/* -------------------------------------------------------------- fixtures -- */

let bookIds = []
let pdfIds = []
let epubIds = []
let coveredIds = []
let deepCursor = ''

async function login() {
  const res = await request('POST', '/api/auth/login', { body: { username: user, password } })
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${res.body}`)
}

async function discover() {
  let cursor = ''
  let pages = 0
  for (;;) {
    const path = `/api/books?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
    const res = await request('GET', path, { keepBytes: true })
    if (res.status !== 200) throw new Error(`list failed: ${res.status} ${res.body}`)
    const page = JSON.parse(res.body)
    for (const book of page.books) {
      bookIds.push(book.id)
      if (book.hasCover) coveredIds.push(book.id)
      if (book.format === 'pdf') pdfIds.push(book.id)
      else epubIds.push(book.id)
    }
    pages += 1
    /* one page past the middle: a cursor is what a reader scrolls with */
    if (pages === 2) deepCursor = page.nextCursor ?? ''
    cursor = page.nextCursor
    if (!cursor) break
  }
  if (bookIds.length === 0) throw new Error('the library is empty: import books first')
}

/* range reads only make sense on a file bigger than one block */
const findBigPdf = async () => {
  for (const id of pdfIds) {
    const res = await request('GET', `/api/books/${id}`, { keepBytes: true })
    const book = JSON.parse(res.body)
    if (book.size > 300_000) return { id, size: book.size }
  }
  return { id: pdfIds[0], size: 20_000 }
}

const pick = (list) => list[Math.floor(Math.random() * list.length)]

let rangePdf = { id: null, size: 0 }

/* ------------------------------------------------------------ scenarios -- */

let sequence = 0

const SCENARIOS = {
  health: () => ({ method: 'GET', path: '/api/health' }),

  /* the shelf first page: count/sum plus the tag distinct happen here */
  shelf: () => ({ method: 'GET', path: '/api/books?limit=60' }),

  shelfDeep: () => ({
    method: 'GET',
    path: `/api/books?limit=60${deepCursor ? `&cursor=${encodeURIComponent(deepCursor)}` : ''}`,
  }),

  search: () => {
    const words = ['lovelace', 'book', 'science', 'document', 'reader', 'fiction']
    return { method: 'GET', path: `/api/books?limit=60&q=${pick(words)}` }
  },

  reading: () => ({ method: 'GET', path: '/api/books?sort=reading&limit=6' }),

  filters: () => {
    const query = pick(['format=pdf', 'format=epub', 'genre=fiction', 'genre=science', 'needsReview=false'])
    return { method: 'GET', path: `/api/books?limit=60&${query}` }
  },

  detail: () => ({ method: 'GET', path: `/api/books/${pick(bookIds)}` }),

  cover: () => ({ method: 'GET', path: `/api/books/${pick(coveredIds)}/cover` }),

  /* a PDF opened by byte range: what the reader does on every page turn */
  pdfrange: () => {
    const start = Math.floor(Math.random() * Math.max(1, rangePdf.size - 65536))
    return {
      method: 'GET',
      path: `/api/books/${rangePdf.id}/file`,
      headers: { range: `bytes=${start}-${start + 65535}` },
    }
  },

  /* an EPUB is one whole download; a real open pulls ~18 KB fixtures */
  download: () => ({ method: 'GET', path: `/api/books/${pick(epubIds)}/file` }),

  /* the debounced progress write, without the debounce: worst case */
  progress: () => {
    sequence += 1
    return {
      method: 'PUT',
      path: `/api/books/${pick(epubIds)}/progress`,
      body: {
        cfi: `epubcfi(/6/4[ch1]!/4/2/2:${sequence % 200})`,
        fraction: (sequence % 100) / 100,
        section: 1,
        updatedAt: Date.now(),
      },
    }
  },

  annotationWrite: () => ({
    method: 'POST',
    path: `/api/books/${pick(epubIds)}/annotations`,
    body: {
      id: randomUUID(),
      kind: 'highlight',
      cfi: 'epubcfi(/6/4[ch1]!/4/2/2:10)',
      excerpt: 'a selected passage',
      note: null,
      color: 'moss',
      createdAt: Date.now(),
    },
  }),

  annotationList: () => ({ method: 'GET', path: `/api/books/${pick(epubIds)}/annotations` }),

  /* both halves of the reader surface, as a device does it */
  mix: () => {
    const roll = Math.random()
    if (roll < 0.45) return SCENARIOS.shelf()
    if (roll < 0.65) return SCENARIOS.detail()
    if (roll < 0.85) return SCENARIOS.cover()
    if (roll < 0.97) return SCENARIOS.progress()
    return SCENARIOS.reading()
  },

  login: () => ({
    method: 'POST',
    path: '/api/auth/login',
    body: { username: user, password },
  }),

  /* wrong password: scrypt plus the throttle row */
  loginBad: () => ({
    method: 'POST',
    path: '/api/auth/login',
    body: { username: user, password: createHash('sha256').update(randomUUID()).digest('hex') },
  }),

  /* unauthenticated noise on the guarded surface */
  unauthorized: () => ({ method: 'GET', path: '/api/books?limit=60', headers: { cookie: 'library_session=nope' } }),
}

/* ---------------------------------------------------------------- runner -- */

function percentile(sorted, fraction) {
  if (sorted.length === 0) return 0
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))
  return sorted[index]
}

async function runPhase(phaseSeconds, scenarioFn, collect) {
  const latencies = []
  const statuses = new Map()
  let bytes = 0
  let errors = 0

  const deadline = Date.now() + phaseSeconds * 1000

  async function worker() {
    while (Date.now() < deadline) {
      try {
        const spec = scenarioFn()
        const res = await request(spec.method, spec.path, { headers: spec.headers, body: spec.body })
        if (collect) {
          latencies.push(res.latencyMs)
          statuses.set(res.status, (statuses.get(res.status) ?? 0) + 1)
          bytes += res.bytes
        }
      } catch {
        if (collect) {
          errors += 1
          statuses.set('error', (statuses.get('error') ?? 0) + 1)
        }
      }
    }
  }

  await Promise.all(Array.from({ length: clients }, worker))
  return { latencies, statuses, bytes, errors, seconds: phaseSeconds }
}

async function main() {
  const scenarioFn = SCENARIOS[scenarioName]
  if (!scenarioFn) throw new Error(`unknown scenario "${scenarioName}" (have: ${Object.keys(SCENARIOS).join(', ')})`)

  if (scenarioName !== 'login' && scenarioName !== 'loginBad' && scenarioName !== 'unauthorized') {
    await login()
  }
  if (!['health', 'login', 'loginBad', 'unauthorized'].includes(scenarioName)) {
    await discover()
    rangePdf = await findBigPdf()
  }

  await runPhase(warmupSeconds, scenarioFn, false)

  const measured = await runPhase(seconds, scenarioFn, true)
  const sorted = measured.latencies.slice().sort((a, b) => a - b)
  const total = sorted.length
  const sum = sorted.reduce((acc, value) => acc + value, 0)
  const statuses = Object.fromEntries([...measured.statuses.entries()].sort())

  const result = {
    label,
    scenario: scenarioName,
    clients,
    seconds,
    requests: total,
    rps: Number((total / measured.seconds).toFixed(1)),
    errors: measured.errors,
    bytesPerSecond: Math.round(measured.bytes / measured.seconds),
    latencyMs: {
      mean: Number((sum / Math.max(1, total)).toFixed(2)),
      p50: Number(percentile(sorted, 0.5).toFixed(2)),
      p90: Number(percentile(sorted, 0.9).toFixed(2)),
      p99: Number(percentile(sorted, 0.99).toFixed(2)),
      max: Number((sorted.at(-1) ?? 0).toFixed(2)),
    },
    statuses,
    at: new Date().toISOString(),
  }

  mkdirSync(outDir, { recursive: true })
  appendFileSync(resolve(outDir, `${label.replace(/[^a-z0-9._-]+/gi, '_')}.jsonl`), JSON.stringify(result) + '\n')

  console.log(
    `${label} · ${scenarioName} · ${clients}c ${seconds}s → ${result.rps} req/s, ` +
      `p50 ${result.latencyMs.p50} ms, p90 ${result.latencyMs.p90} ms, p99 ${result.latencyMs.p99} ms, ` +
      `max ${result.latencyMs.max} ms, ${result.errors} errors, ${JSON.stringify(statuses)}`,
  )
}

await main()
