import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * The PWA was retired (ADR-0064): the web client is online-only, and no source
 * comment may still present the deleted worker as a live cache.
 * `scripts/check-docs.mjs` rule 7i enforces the same sentence; this test reads
 * the real source tree so the claim cannot come back behind a green guard.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ROOTS = ['src', 'app', 'server', 'shared', 'electron', 'scripts', 'e2e', 'desktop']
const EXTENSIONS = /\.(ts|tsx)$/

/* Built in pieces so this file's own source cannot match the pattern it looks for. */
const STALE = new RegExp(
  [
    ['service', 'worker'].join(' '),
    'worker' + "'s (?:cover )?" + 'cache',
    'worker ' + 'claims',
    'no ' + 'worker registers',
  ].join('|'),
  'i',
)
const RETIRED = /\bretired\b|\bsuperseded\b|ADR-0064|ADR-0095/i

function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.tmp' || entry.name === 'build') continue
      yield* sourceFiles(path)
    } else if (EXTENSIONS.test(entry.name)) {
      yield path
    }
  }
}

test('no source comment presents the retired service worker as a live cache', () => {
  const offenders: string[] = []
  for (const dir of ROOTS) {
    for (const path of sourceFiles(dir)) {
      const lines = readFileSync(join(ROOT, path), 'utf8').split('\n')
      lines.forEach((line, index) => {
        if (STALE.test(line) && !RETIRED.test(line)) offenders.push(`${path}:${index + 1}  ${line.trim()}`)
      })
    }
  }
  assert.deepEqual(offenders, [], offenders.join('\n'))
})

test('the README annotation page size matches the limit the client asks for', () => {
  const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
  const stated = /the list arrives in pages of (\d+)/.exec(readme)
  assert.ok(stated, 'README.md states the annotation page size')
  const api = readFileSync(join(ROOT, 'app/lib/api.ts'), 'utf8')
  const limit = /ANNOTATION_PAGE_LIMIT = (\d+)/.exec(api)
  assert.ok(limit, 'app/lib/api.ts defines ANNOTATION_PAGE_LIMIT')
  const repository = readFileSync(join(ROOT, 'server/reader/repository.ts'), 'utf8')
  const max = /ANNOTATION_PAGE_SIZE_MAX = (\d+)/.exec(repository)
  assert.ok(max, 'server/reader/repository.ts defines ANNOTATION_PAGE_SIZE_MAX')
  assert.equal(
    Number(stated[1]),
    Number(limit[1]),
    `README.md says annotation pages arrive in pages of ${stated[1]}, but the client asks for ${limit[1]}`,
  )
  assert.ok(
    Number(stated[1]) <= Number(max[1]),
    `README.md says annotation pages of ${stated[1]}, above the route's ceiling of ${max[1]}`,
  )
})

test('every step of the CI docs job is a command AGENTS.md documents', () => {
  const agents = readFileSync(join(ROOT, 'AGENTS.md'), 'utf8')
  const section = /^## Commands\s*\n([\s\S]*?)(?=^## )/m.exec(agents)
  assert.ok(section, 'AGENTS.md has a § Commands section')
  const commands = section[1]

  const lines = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8').split('\n')
  const start = lines.findIndex((line) => line === '  docs:')
  assert.notEqual(start, -1, 'ci.yml has a docs job')
  let end = lines.length
  for (let index = start + 1; index < lines.length; index++) {
    if (/^  [A-Za-z0-9_-]+:\s*$/.test(lines[index])) {
      end = index
      break
    }
  }
  const job = lines.slice(start + 1, end).join('\n')
  const steps = [...job.matchAll(/^\s+run:\s*(.+)$/gm)].map((match) => match[1].trim())
  assert.ok(steps.length > 0, 'the docs job has run steps')

  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
  for (const step of steps) {
    const script = Object.keys(pkg.scripts).find((name) => pkg.scripts[name] === step)
    const documented = [step, ...(script ? [`npm run ${script}`] : [])]
    assert.ok(
      documented.some((form) => commands.includes(form)),
      `AGENTS.md § Commands must document the docs job step "${step}"${script ? ` (as \`npm run ${script}\`)` : ' verbatim'}`,
    )
  }
})

test('AGENTS.md documents the covers:cap flags with npm\'s -- separator', () => {
  const agents = readFileSync(join(ROOT, 'AGENTS.md'), 'utf8')
  const line = agents.split('\n').find((text) => /npm run covers:cap\b/.test(text))
  assert.ok(line, 'AGENTS.md documents npm run covers:cap')
  for (const flag of ['--dry-run', '--force']) {
    assert.ok(
      line.includes(`-- ${flag}`),
      `AGENTS.md must document \`npm run covers:cap -- ${flag}\`, not the bare flag: ${line.trim()}`,
    )
  }
})
