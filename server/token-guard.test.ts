import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * The guard is a script that walks the tree from its own location, so it is
 * exercised the way `npm run build` runs it: a real script, a real tree, its
 * exit status. A copied script under `<tmp>/scripts/` roots at `<tmp>/`.
 */

const SCRIPT = fileURLToPath(new URL('../scripts/check-tokens.mjs', import.meta.url))

const dirs: string[] = []

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

/** Copy the guard plus a fixture tree into a temp root and run it there. */
function runGuard(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'library-tokens-'))
  dirs.push(root)
  mkdirSync(join(root, 'scripts'), { recursive: true })
  copyFileSync(SCRIPT, join(root, 'scripts', 'check-tokens.mjs'))

  for (const [name, body] of Object.entries(files)) {
    const path = join(root, name)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, body)
  }

  const result = spawnSync(process.execPath, [join(root, 'scripts', 'check-tokens.mjs')], {
    cwd: root,
    encoding: 'utf8',
  })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

const probe = (line: string) => ({ 'app/probe.tsx': `export const Probe = () => <p ${line} />\n` })

/* ------------------------------------------------------------ inline hex -- */

test('a six-digit inline hex in a .tsx fails the guard', () => {
  const { status, output } = runGuard(probe(`style={{ color: '#1B211B' }}`))
  assert.equal(status, 1, output)
  assert.match(output, /inline hex/)
})

test('a three-digit inline hex in a .tsx fails the guard', () => {
  const { status, output } = runGuard(probe(`style={{ color: '#fff' }}`))
  assert.equal(status, 1, output)
  assert.match(output, /inline hex/)
})

test('an eight-digit inline hex in a .tsx fails the guard', () => {
  const { status, output } = runGuard(probe(`style={{ color: '#1B211BFF' }}`))
  assert.equal(status, 1, output)
  assert.match(output, /inline hex/)
})

test('a .tsx with no colour literal passes the guard', () => {
  const { status, output } = runGuard(
    probe(`className="text-body text-ink"`),
  )
  assert.equal(status, 0, output)
})

/* A `#` is not a colour on its own: an anchor id, an SVG fragment and an issue
 * number all look like one, and a guard that reds them gets switched off. */
test('a hash that paints nothing is not a colour literal', () => {
  const lines = [
    probe(`href="#add"`),
    probe(`dangerouslySetInnerHTML={{ __html: '<rect clipPath="url(#fade)" />' }}`),
    probe(`data-note="see #1234"`),
  ]
  for (const files of lines) {
    const { status, output } = runGuard(files)
    assert.equal(status, 0, output)
  }
})

test('a colour in a border shorthand is still a literal', () => {
  const { status, output } = runGuard(probe(`style={{ borderTop: '1px solid #fff' }}`))
  assert.equal(status, 1, output)
  assert.match(output, /inline hex/)
})

/* ---------------------------------------------- reading-theme preview -- */

const css = (block: string) => ({ 'src/index.css': `@layer components {\n${block}\n}\n` })

test('a reading-theme preview may not paint from a mode-varying token', () => {
  const { status, output } = runGuard(
    css('  .reader-preview-x {\n    background-color: rgb(var(--page));\n  }'),
  )
  assert.equal(status, 1, output)
  assert.match(output, /reader-preview-x/)
})

test('a reading-theme preview painted from its reader token passes', () => {
  const { status, output } = runGuard(
    css('  .reader-preview-x {\n    background-color: var(--reader-paper-bg);\n    color: var(--reader-paper-ink);\n  }'),
  )
  assert.equal(status, 0, output)
})

test('a shared selector list does not hide a preview', () => {
  const { status, output } = runGuard(
    css('  .reader-preview-x, .paper-swatch {\n    background-color: var(--page);\n  }'),
  )
  assert.equal(status, 1, output)
  assert.match(output, /reader-preview-x/)
})

test('a preview descendant selector is the preview too', () => {
  const { status, output } = runGuard(
    css('  .reader-preview-x .swatch {\n    color: var(--page);\n  }'),
  )
  assert.equal(status, 1, output)
})

test('a focus ring on a preview is not the previews colour', () => {
  const { status, output } = runGuard(
    css('  .reader-preview-x {\n    outline: 2px solid var(--focus);\n  }'),
  )
  assert.equal(status, 0, output)
})

test('a token read through rgb() is a reader token', () => {
  const { status, output } = runGuard(
    css('  .reader-preview-x {\n    background: rgb(var(--reader-paper-bg));\n  }'),
  )
  assert.equal(status, 0, output)
})

/* ------------------------------------------------- camelCase inline style -- */

test('a camelCase inline style hex in a .tsx fails the guard', () => {
  const lines = [
    `style={{ backgroundColor: '#fff' }}`,
    `style={{ boxShadow: '0 0 0 #fff' }}`,
    `style={{ backgroundImage: 'linear-gradient(#fff,#000)' }}`,
    `style={{ textShadow: '0 0 0 #fff' }}`,
    `style={{ 'background-color': '#fff' }}`,
  ]
  for (const line of lines) {
    const { status, output } = runGuard(probe(line))
    assert.equal(status, 1, `${line}\n${output}`)
    assert.match(output, /inline hex/)
  }
})

/* --------------------------------------------------- nested html targets -- */

test('an html file under desktop is scanned like the top-level entries', () => {
  const { status, output } = runGuard({
    'desktop/index.html': '<div class="text-[13px]">x</div>\n',
  })
  assert.equal(status, 1, output)
})
