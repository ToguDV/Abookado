import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * `scripts/check-docs.mjs` walks the tree from its own location, so it is
 * exercised on a real copy of the repository: a bad citation or stale worker
 * comment is planted and the script's exit status is the assertion.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const COPY = [
  'src',
  'app',
  'server',
  'shared',
  'electron',
  'scripts',
  'e2e',
  'docs',
  '.github',
  'desktop',
  'README.md',
  'AGENTS.md',
  'package.json',
]

const roots: string[] = []

after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true })
})

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'library-docs-'))
  roots.push(root)
  for (const name of COPY) cpSync(join(ROOT, name), join(root, name), { recursive: true })
  return root
}

function runDocs(root: string) {
  const result = spawnSync(process.execPath, [join(root, 'scripts', 'check-docs.mjs')], {
    cwd: root,
    encoding: 'utf8',
  })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

test('a bad ADR citation in desktop fails the docs guard', () => {
  const root = fixture()
  const path = join(root, 'desktop', 'ConnectScreen.tsx')
  const bogus = ['ADR', '9999'].join('-')
  writeFileSync(path, `${readFileSync(path, 'utf8')}\n// ${bogus} test\n`)

  const { status, output } = runDocs(root)
  assert.equal(status, 1, output)
  assert.match(output, /\[adr-ref\]/)
  assert.match(output, /desktop\/ConnectScreen\.tsx/)
})

test('a stale worker cache comment in server fails the docs guard', () => {
  const root = fixture()
  const path = join(root, 'server', 'catalogue', 'backfill.ts')
  const stale = `// the ${['worker', 's'].join("'")} cache`
  writeFileSync(path, `${readFileSync(path, 'utf8')}\n${stale}\n`)

  const { status, output } = runDocs(root)
  assert.equal(status, 1, output)
  assert.match(output, /\[source-worker\]/)
  assert.match(output, /server\/catalogue\/backfill\.ts/)
})
