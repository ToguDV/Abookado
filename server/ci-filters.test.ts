import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * The paths a CI job runs or reads have to start the job that catches their
 * breakage (ADR-0016). The classification lives only in `.github/workflows/ci.yml`,
 * so these tests read those regexes directly and check them against real paths.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const CI = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')

function filters() {
  const lines = CI.split('\n')
  const patterns = lines
    .map((line) => /grep -Eq '([^']+)'/.exec(line)?.[1])
    .filter((pattern): pattern is string => pattern !== undefined)
  assert.equal(patterns.length, 4, `expected four path filters, read ${patterns.length}`)
  const [code, docker, docs, desktop] = patterns
  return {
    code: new RegExp(code),
    docker: new RegExp(docker),
    docs: new RegExp(docs),
    desktop: new RegExp(desktop),
  }
}

test('the code filter matches the desktop shell it guards the tokens of', () => {
  const { code } = filters()
  for (const path of ['desktop/ConnectScreen.tsx', 'desktop/index.html']) {
    assert.match(path, code, `code filter must match ${path}`)
  }
})

test('the docs job runs for every non-Markdown input the docs guard reads', () => {
  const { docs } = filters()
  const inputs = [
    '.github/workflows/ci.yml',
    'scripts/check-links.mjs',
    'server/reader/routes.ts',
    'server/catalogue/routes.ts',
    'electron/probe.ts',
    'app/lib/pdfCover.ts',
    'shared/books.ts',
    'src/catalog/sections.ts',
    'src/components/Button.tsx',
    'app/screens/LibraryScreen.tsx',
    'server/app.ts',
    'electron/main.ts',
    'scripts/check-docs.mjs',
    'e2e/app.spec.ts',
    'desktop/ConnectScreen.tsx',
    'public/vendor/foliate-js/paginator.js',
  ]
  for (const path of inputs) {
    assert.match(path, docs, `docs filter must match ${path}`)
  }
})

test('the desktop filter matches the suites, scripts and configs its job runs', () => {
  const { desktop } = filters()
  const inputs = [
    'e2e/desktop.ts',
    'scripts/desktop-smoke.mjs',
    'scripts/electron-build.mjs',
    'vite.config.ts',
    'shared/serverAddress.ts',
    'app/screens/LibraryScreen.tsx',
    'app/main.tsx',
    'index.html',
    'components/index.html',
    'public/vendor/foliate-js/paginator.js',
  ]
  for (const path of inputs) {
    assert.match(path, desktop, `desktop filter must match ${path}`)
  }
})
