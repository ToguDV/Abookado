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
  'public',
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

test('a cover paragraph that promises only the rendered width fails the docs guard', () => {
  const root = fixture()
  const path = join(root, 'docs', 'API.md')
  const lines = readFileSync(path, 'utf8').split('\n')
  const start = lines.findIndex((line) => line.includes('cover?w='))
  const end = lines.findIndex((line, index) => index >= start && line.includes('served untouched.'))
  assert.ok(start !== -1 && end >= start, 'the cover promise paragraph is missing from docs/API.md')
  lines.splice(
    start,
    end - start + 1,
    '`GET /api/books/:id/cover?w=<128|192|320|448>` answers the jacket rendered at that width, so the',
    'shelf, the drawer and the edit form each get the size they paint instead of downscaling 1200 px',
    'nine times over (ADR-0053); with no `w` the stored file is served untouched.',
  )
  writeFileSync(path, lines.join('\n'))

  const { status, output } = runDocs(root)
  assert.equal(status, 1, output)
  assert.match(output, /\[api-cover-enlarged\]/)
  assert.match(output, /docs\/API\.md/)
})

test('a tombstone rule that only says newer than this create fails the docs guard', () => {
  const root = fixture()
  const path = join(root, 'docs', 'API.md')
  const lines = readFileSync(path, 'utf8').split('\n')
  const at = lines.findIndex((line) => line.includes('409 {"error":"deleted"}'))
  assert.notEqual(at, -1, 'the 409 deleted rule is missing from docs/API.md')
  lines[at] = '# 409 {"error":"deleted"} when the id is a tombstone newer than this create (ADR-0040)'
  writeFileSync(path, lines.join('\n'))

  const { status, output } = runDocs(root)
  assert.equal(status, 1, output)
  assert.match(output, /\[api-annotation-tombstone\]/)
  assert.match(output, /docs\/API\.md/)
})

test('bad ADR citations under public/ and in HTML files fail the docs guard', () => {
  const root = fixture()
  const bogus = ['ADR', '9999'].join('-')
  const plants: Array<[string, string]> = [
    [join(root, 'public', 'vendor', 'foliate-js', 'paginator.js'), `\n// ${bogus} test\n`],
    [join(root, 'public', 'vendor', 'foliate-js', 'VENDORED.md'), `\n${bogus} test\n`],
    [join(root, 'desktop', 'index.html'), `\n<!-- ${bogus} test -->\n`],
  ]
  for (const [path, suffix] of plants) writeFileSync(path, `${readFileSync(path, 'utf8')}${suffix}`)

  const { status, output } = runDocs(root)
  assert.equal(status, 1, output)
  assert.match(output, /public\/vendor\/foliate-js\/paginator\.js:\d+\s+\[adr-ref\]/)
  assert.match(output, /public\/vendor\/foliate-js\/VENDORED\.md:\d+\s+\[adr-ref\]/)
  assert.match(output, /desktop\/index\.html:\d+\s+\[adr-ref\]/)
})
