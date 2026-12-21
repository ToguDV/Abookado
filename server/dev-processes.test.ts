import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

/**
 * `scripts/lib/dev-processes.mjs` decides whether a listener on a dev port is
 * ours by its working directory: `root` is the checkout, and a listener in
 * another project (or the owner's production server on 8787) is not ours to
 * stop. The module is `.mjs` and lives outside `tsconfig.server`'s inputs, so
 * the search runs in a node child process that reports the pids it found.
 */

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const MODULE = pathToFileURL(join(ROOT, 'scripts', 'lib', 'dev-processes.mjs')).href

function startListener(cwd: string): Promise<{ child: ChildProcess; port: number }> {
  const child = spawn(
    process.execPath,
    [
      '-e',
      "require('node:http').createServer((req, res) => res.end('x')).listen(0, '127.0.0.1', function () { console.log(this.address().port) })",
    ],
    { cwd, stdio: ['ignore', 'pipe', 'inherit'] },
  )

  return new Promise((resolve, reject) => {
    let output = ''
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString()
      const port = Number(output.trim())
      if (Number.isInteger(port) && port > 0) resolve({ child, port })
    })
    child.once('error', reject)
    child.once('exit', (code) => reject(new Error(`listener exited ${String(code)} before a port`)))
  })
}

function findFor(port: number): Promise<number[]> {
  const script = `
    import { findDevProcesses } from ${JSON.stringify(MODULE)}
    const found = findDevProcesses({ root: ${JSON.stringify(ROOT)}, ports: [${port}] })
    console.log(JSON.stringify([...found.keys()]))
  `
  return new Promise((resolve, reject) => {
    const probe = spawn(process.execPath, ['--input-type=module', '-e', script], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    let output = ''
    probe.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()))
    probe.once('error', reject)
    probe.once('exit', (code) => {
      if (code !== 0) return reject(new Error(`probe exited ${String(code)}`))
      try {
        resolve(JSON.parse(output.trim()) as number[])
      } catch (error) {
        reject(error)
      }
    })
  })
}

test('a listener on a dev port in another checkout is not ours to stop', async () => {
  const elsewhere = mkdtempSync(join(tmpdir(), 'other-checkout-'))
  const { child, port } = await startListener(elsewhere)
  try {
    const found = await findFor(port)
    assert.equal(
      found.includes(child.pid as number),
      false,
      `pid ${String(child.pid)} in ${elsewhere} was claimed as this checkout's dev loop`,
    )
  } finally {
    child.kill('SIGKILL')
    rmSync(elsewhere, { recursive: true, force: true })
  }
})

test('a listener on a dev port in this checkout is still found', async () => {
  const { child, port } = await startListener(ROOT)
  try {
    const found = await findFor(port)
    assert.equal(
      found.includes(child.pid as number),
      true,
      `pid ${String(child.pid)} in ${ROOT} was not found`,
    )
  } finally {
    child.kill('SIGKILL')
  }
})
