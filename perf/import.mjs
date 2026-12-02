#!/usr/bin/env node
/**
 * Imports the generated fixtures through the API, the way a browser does.
 * Sequential on purpose: the importer hashes and parses the file, and this is
 * the seed, not the measurement.
 *
 *   node .tmp/perf/import.mjs --base http://127.0.0.1:8787 --dir .tmp/perf/books
 */
import { createReadStream, readdirSync, statSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { join, resolve } from 'node:path'

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce((pairs, value, index, all) => {
      if (value.startsWith('--')) pairs.push([value.slice(2), all[index + 1]])
      return pairs
    }, []),
)

const base = new URL(args.base ?? 'http://127.0.0.1:8787')
const dir = resolve(args.dir ?? '.tmp/perf/books')
const password = args.password ?? 'loadtest-password'

const files = readdirSync(dir)
  .filter((name) => /\.(epub|pdf|azw3)$/i.test(name))
  .filter((name) => !name.startsWith('bulk-') && name !== 'large-document.pdf')
  .sort()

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
        res.on('end', () => (res.statusCode === 200 ? resolvePromise() : reject(new Error(`login ${res.statusCode}`))))
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}

const boundary = '----loadtestboundary'

function uploadFile(path) {
  const size = statSync(path).size
  const head = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${path.split('/').pop()}"\r\n` +
      'Content-Type: application/octet-stream\r\n\r\n',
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
          'content-length': head.length + size + tail.length,
        },
      },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => (text += chunk))
        res.on('end', () =>
          resolvePromise({ status: res.statusCode, ms: Date.now() - started, text, size }),
        )
      },
    )
    req.on('error', reject)
    req.write(head)
    createReadStream(path)
      .on('error', reject)
      .on('end', () => {
        req.end(tail)
      })
      .pipe(req, { end: false })
  })
}

await login()

let imported = 0
let bytes = 0
let slowest = 0
const started = Date.now()

for (const name of files) {
  const result = await uploadFile(join(dir, name))
  if (result.status !== 201) {
    console.error(`✖ ${name}: ${result.status} ${result.text.slice(0, 160)}`)
    continue
  }
  imported += 1
  bytes += result.size
  slowest = Math.max(slowest, result.ms)
  if (imported % 50 === 0) console.log(`  ${imported}/${files.length} imported`)
}

const elapsed = (Date.now() - started) / 1000
console.log(
  `imported ${imported}/${files.length} (${(bytes / 1024 / 1024).toFixed(1)} MB) in ${elapsed.toFixed(1)} s` +
    ` — ${(bytes / 1024 / 1024 / elapsed).toFixed(2)} MB/s, slowest single import ${slowest} ms`,
)
