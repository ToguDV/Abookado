#!/usr/bin/env node
/**
 * Concurrent imports: N real 30 MB EPUBs, all at once, through the container.
 * A byte is flipped per run so the digest is new (a replayed file would hit the
 * duplicate path and never touch the disk).
 *
 *   node .tmp/perf/upload.mjs --count 4 --label tiny-128m
 */
import { readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { join, resolve } from 'node:path'

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, index, all) => {
    if (value.startsWith('--')) pairs.push([value.slice(2), all[index + 1]])
    return pairs
  }, []),
)

const base = new URL(args.base ?? 'http://127.0.0.1:8787')
const count = Number(args.count ?? 3)
const label = args.label ?? 'upload'
const dir = resolve(args.dir ?? '.tmp/perf/books')
const boundary = '----uploadboundary'
const password = args.password ?? 'loadtest-password'

let cookie = ''

function login() {
  return new Promise((resolvePromise, reject) => {
    const body = Buffer.from(JSON.stringify({ username: args.user ?? 'owner', password }))
    const req = httpRequest(
      {
        host: base.hostname,
        port: base.port,
        method: 'POST',
        path: '/api/auth/login',
        headers: { 'content-type': 'application/json', 'content-length': body.length },
      },
      (res) => {
        const setCookie = res.headers['set-cookie']
        if (setCookie) cookie = setCookie.map((value) => value.split(';')[0]).join('; ')
        res.resume()
        res.on('end', () =>
          res.statusCode === 200 ? resolvePromise() : reject(new Error(`login ${res.statusCode}`)),
        )
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}

function load(index) {
  const bytes = readFileSync(join(dir, `bulk-${(index % 8) + 1}.epub`))
  /* one byte inside the archive's payload: same size, a different digest */
  const at = 60_000 + ((index * 7_919) % 1_000_000)
  bytes[at] = (bytes[at] + 1 + index) & 0xff
  return bytes
}

function upload(name, payload) {
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\n` +
      'Content-Type: application/epub+zip\r\n\r\n',
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)

  return new Promise((resolvePromise, reject) => {
    const started = Date.now()
    const req = httpRequest(
      {
        host: base.hostname,
        port: base.port,
        method: 'POST',
        path: '/api/books',
        headers: {
          cookie,
          'content-type': `multipart/form-data; boundary=${boundary}`,
          'content-length': head.length + payload.length + tail.length,
        },
      },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => (text += chunk))
        res.on('end', () => {
          let id = null
          try {
            id = JSON.parse(text).book?.id ?? null
          } catch {}
          resolvePromise({ status: res.statusCode, ms: Date.now() - started, id, text })
        })
      },
    )
    req.on('error', reject)
    req.write(head)
    req.write(payload)
    req.end(tail)
  })
}

await login()

const payloads = Array.from({ length: count }, (_, index) => load(index))
const mb = payloads[0].length / 1024 / 1024
const started = Date.now()
const results = await Promise.all(
  payloads.map((payload, index) => upload(`bulk-${label}-${index}.epub`, payload)),
)
const elapsed = (Date.now() - started) / 1000
const ok = results.filter((result) => result.status === 201 || result.status === 200).length

console.log(
  `${label} · ${count} × ${mb.toFixed(0)} MB uploaded concurrently → ${ok}/${count} accepted in ` +
    `${elapsed.toFixed(1)} s (${((count * mb) / elapsed).toFixed(1)} MB/s aggregate), ` +
    `slowest ${Math.max(...results.map((r) => r.ms))} ms, statuses ` +
    JSON.stringify(results.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {})),
)
if (ok !== count) console.log(results.map((r) => `${r.status}: ${r.text.slice(0, 140)}`).join('\n'))

/* keep the volume from filling up between phases */
for (const result of results) {
  if (!result.id) continue
  await new Promise((resolvePromise) => {
    const req = httpRequest(
      { host: base.hostname, port: base.port, method: 'DELETE', path: `/api/books/${result.id}`, headers: { cookie } },
      (res) => {
        res.resume()
        res.on('end', resolvePromise)
      },
    )
    req.on('error', resolvePromise)
    req.end()
  })
}
