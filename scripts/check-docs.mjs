#!/usr/bin/env node
/*
 * Docs guard: fails when the documentation stops being what this repository says it is.
 *
 *   node scripts/check-docs.mjs
 *
 * Seven rules, each one a sentence the repository already states in prose:
 *
 *   1. `docs/DECISIONS.md` is the index over `docs/adr/`: one row per file, one file
 *      per row, contiguous numbers from 0001 with no gap and no duplicate, every file
 *      opening with `# ADR-#### — ` and carrying a `**Status**` line. The row is
 *      compared with the file it names — its title, its date and its status — so a
 *      retitled, re-dated or reversed decision cannot sit behind a stale index.
 *   2. Every `ADR-####` mentioned in the docs or in the source tree names a decision
 *      that exists — a citation nobody can follow is a decision nobody can check.
 *   3. Counts are read, not retyped: every doc that states a specimen, section or
 *      component total is compared against `src/catalog/sections.ts` (the registry the
 *      sheet renders and the smoke suite walks) or against the component table in
 *      `README.md`, which is the list an agent reads before composing.
 *   4. Every script in the root `package.json` is a command `AGENTS.md` names —
 *      `npm run <script>`, delimited, so `test` is not satisfied by `test:smoke` — or is
 *      listed in `INTERNAL` below with the reason a contributor does not run it.
 *   5. No document outgrows its budget (`BUDGETS` below).
 *   6. A fact with one home is not restated in a second file (`ONE_HOME` below).
 *   7. A document's claim about the code is checked against the code: the CI filter
 *      runs the suites it says it runs, the wire contract's sentences hold for every
 *      route that exists, and a retired mechanism is not described as a live one.
 *
 * Deliberately dependency-free — `node:` imports only — because the `docs` CI job runs
 * it without `npm ci`. It is not part of `npm run build`: the build job runs on code
 * changes and this job on Markdown — plus the three inputs that are not Markdown: the
 * script table in `package.json`, the registry it counts and this file. The guard needs
 * the source tree, which the docs job checks out anyway.
 *
 * Every failure names the file and the rule, and any failure is a non-zero exit. A budget is
 * fixed in the file; a canary that has moved is fixed by deciding where the fact lives.
 *
 * The mutation that proves each rule can fail lives in the PR that added it: a check nobody
 * has seen go red is a check nobody should trust.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/**
 * The size contract. A doc that outgrows its budget is documenting something that
 * belongs in another file: move the fact to its home, or write the ADR that carries
 * it. If a file is over, the file changes — never this table.
 *
 * Each number is a ceiling with room to grow *inside* it (roughly 6–10% at the time of
 * writing), not a fitted shirt. Raising one is its own PR that says which fact moved
 * out of the file, or that the doc's job changed; a restructure that lands on the exact
 * number has moved the mess, not fixed it.
 */
const BUDGETS = {
  'README.md': 480,
  'AGENTS.md': 350,
  'docs/ARCHITECTURE.md': 340,
  'docs/DECISIONS.md': 140,
  'docs/CONVENTIONS.md': 155,
  'docs/BACKLOG.md': 120,
  'docs/DEPLOYMENT.md': 340,
  'docs/API.md': 240,
}

/**
 * Scripts a contributor never needs to have documented, each with the one-line reason.
 * Everything else in `package.json.scripts` must appear in `AGENTS.md` § Commands as
 * `npm run <script>`. `bare: true` relaxes that to the script's name inside a code span,
 * for the variants no one can run here.
 */
const INTERNAL = {
  // The image's bundle: the Dockerfile runs it, so no one types it on a workstation.
  'build:server': { reason: 'the Dockerfile bundles the image with it, not a workstation command' },
  // The two per-OS variants of `desktop:build`. Neither can run on this repository's own
  // machine — macOS builds the dmg, Windows the NSIS installer — so AGENTS.md names them
  // bare, in the sentence about `desktop:build`, and the bare name must be in a code span.
  'desktop:build:mac': {
    bare: true,
    reason: 'a macOS-only variant of desktop:build, named bare in the desktop:build line',
  },
  'desktop:build:win': {
    bare: true,
    reason: 'a Windows-only variant of desktop:build, named bare in the desktop:build line',
  },
}

/**
 * A canary, not a proof. These are the facts two files are most likely to end up
 * saying twice — a route table, the backup recipe, the wire's auth header, the list of
 * gaps — so each probe must appear in exactly one document, its named home. It is a
 * grep, so it cannot catch a paraphrase; it catches the copy-paste, which is how the
 * duplication actually happened last time.
 *
 * `docs/adr/` is out of scope on purpose: an ADR is evidence and quotes freely. The
 * source tree is out of scope too — the wire header lives in `shared/auth.ts` because
 * that is where it is implemented.
 */
const ONE_HOME = [
  { probe: '| Route | Cookie | Answers |', home: 'docs/API.md', fact: 'the auth route table' },
  { probe: 'Authorization: Bearer', home: 'docs/API.md', fact: "the wire's auth header" },
  { probe: "pragma('integrity_check')", home: 'docs/DEPLOYMENT.md', fact: 'the backup verification' },
  { probe: '## Known gaps', home: 'docs/ARCHITECTURE.md', fact: 'the numbered gap list' },
]

/** Directories never walked: build output, installs, and generated native code. */
const SKIP_DIRS = new Set(['node_modules', '.git', '.tmp', 'build'])
const SKIP_PATHS = new Set(['mobile/android'])
const SOURCE_ROOTS = ['src', 'app', 'server', 'shared', 'mobile', 'electron', 'scripts', 'e2e']
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.json', '.yml']

const failures = []
let checks = 0

const read = (path) => readFileSync(join(ROOT, path), 'utf8')
const lines = (text) => text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
const lineAt = (text, index) => text.slice(0, index).split('\n').length

function fail(file, line, rule, detail) {
  failures.push({ file, line, rule, detail })
  checks++
}

/** Every file under a directory that the predicate accepts, relative to `ROOT`. */
function walk(dir, accept, out = []) {
  const abs = join(ROOT, dir)
  if (!existsSync(abs) || !statSync(abs).isDirectory()) return out
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || SKIP_PATHS.has(path) || /^dist/.test(entry.name)) continue
      walk(path, accept, out)
    } else if (accept(path)) {
      out.push(path)
    }
  }
  return out
}

const isMarkdown = (path) => path.endsWith('.md')
const isSource = (path) => SOURCE_EXTENSIONS.some((extension) => path.endsWith(extension))

// ---------------------------------------------------------------------------
// 1. ADR index integrity
// ---------------------------------------------------------------------------
const adrDir = 'docs/adr'
const adrNames = existsSync(join(ROOT, adrDir)) ? readdirSync(join(ROOT, adrDir)) : []
const adrFiles = adrNames.filter((name) => /^ADR-\d{4}-.+\.md$/.test(name)).sort()
const indexText = read('docs/DECISIONS.md')

// The directory is the index's second half: a file it cannot name is a decision with
// no row, and it would leave the table looking complete.
for (const name of adrNames) {
  if (!name.endsWith('.md')) continue
  if (/^ADR-\d{4}-.+\.md$/.test(name)) checks++
  else fail(`${adrDir}/${name}`, 0, 'adr-index', 'an ADR file is named ADR-####-<slug>.md')
}

const rows = new Map()
// The row is read whole, cells and all: an index that only matched the number would let a
// retitled decision, a stale date or a superseded one that still says Accepted look right.
const ROW = /^\|\s*\[ADR-(\d{4})\]\(([^)]+)\)\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*(.*?)\s*\|\s*$/gm
for (const match of indexText.matchAll(ROW)) {
  const [, number, target, date, status, decision] = match
  const line = lineAt(indexText, match.index)

  if (!existsSync(resolve(ROOT, dirname('docs/DECISIONS.md'), target)))
    fail('docs/DECISIONS.md', line, 'adr-index', `ADR-${number} links to ${target}, which does not exist`)
  else checks++

  const fileNumber = /ADR-(\d{4})-/.exec(target)?.[1]
  if (fileNumber !== number)
    fail('docs/DECISIONS.md', line, 'adr-index', `row ${number} links to ${target}, whose number is ${fileNumber ?? 'absent'}`)
  else checks++

  if (rows.has(number)) fail('docs/DECISIONS.md', line, 'adr-index', `ADR-${number} has a second row`)
  else checks++
  rows.set(number, { line, date: date.trim(), status: status.trim(), decision: decision.trim() })
}

/** What the Status cell must say, read off the file's own status line. */
function expectedStatus(statusLine) {
  const superseded = /Superseded by ADR-(\d{4})/.exec(statusLine)
  if (superseded) return `Superseded by ADR-${superseded[1]}`
  if (/retired by ADR-|amended by/.test(statusLine)) return 'Amended'
  return 'Accepted'
}

const DATE = /(\d{4}-\d{2}-\d{2})/

for (const name of adrFiles) {
  const path = `${adrDir}/${name}`
  const number = name.slice(4, 8)
  const text = read(path)
  checks++

  const row = rows.get(number)
  if (!row) fail('docs/DECISIONS.md', 0, 'adr-index', `${path} has no row in the index`)

  const [first, ...rest] = text.split('\n')
  if (text.startsWith(`# ADR-${number} — `)) checks++
  else fail(path, 1, 'adr-index', `first line is ${JSON.stringify(first).slice(0, 72)}, expected "# ADR-${number} — <title>"`)

  const statusLine = rest.find((line) => line.startsWith('**Status**'))
  if (statusLine) checks++
  else fail(path, 0, 'adr-index', 'no `**Status**` line')

  // The row and the file are two copies of one decision: whichever drifted, the index is
  // the reader's only list, so this is where the disagreement is reported.
  if (!row) continue

  const title = first.replace(/^# ADR-\d{4} — /, '').trim()
  if (title === row.decision) checks++
  else
    fail(
      'docs/DECISIONS.md',
      row.line,
      'adr-index',
      `this row's Decision is ${JSON.stringify(row.decision)}; ${path} is titled ${JSON.stringify(title)}`,
    )

  if (!statusLine) continue

  const date = DATE.exec(statusLine)?.[1]
  if (date === row.date) checks++
  else
    fail(
      'docs/DECISIONS.md',
      row.line,
      'adr-index',
      `this row dates ADR-${number} ${row.date}; its status line says ${date ?? 'no date'} (${path})`,
    )

  const status = expectedStatus(statusLine)
  if (status === row.status) checks++
  else
    fail(
      'docs/DECISIONS.md',
      row.line,
      'adr-index',
      `this row's Status is ${JSON.stringify(row.status)}; the status line in ${path} makes it ${JSON.stringify(status)}`,
    )
}

const numbers = adrFiles.map((name) => name.slice(4, 8))
for (let expected = 1; expected <= numbers.length; expected++) {
  const number = String(expected).padStart(4, '0')
  if (numbers[expected - 1] === number) checks++
  else fail('docs/adr', 0, 'adr-index', `expected ADR-${number}, found ${numbers[expected - 1] ?? 'nothing'} — the numbers must be contiguous from 0001, with no gap and no duplicate`)
}

// ---------------------------------------------------------------------------
// 2. ADR references resolve
// ---------------------------------------------------------------------------
const known = new Set(numbers)
const referenceFiles = [
  'README.md',
  'AGENTS.md',
  ...walk('docs', isMarkdown),
  ...SOURCE_ROOTS.flatMap((dir) => walk(dir, isSource)),
]

for (const path of referenceFiles) {
  const text = read(path)
  for (const match of text.matchAll(/\bADR-(\d{4})\b/g)) {
    if (known.has(match[1])) checks++
    else fail(path, lineAt(text, match.index), 'adr-ref', `ADR-${match[1]} is not a decision in ${adrDir}/`)
  }
}

// ---------------------------------------------------------------------------
// 3. Counts are read, not retyped
// ---------------------------------------------------------------------------

/** The text of every `items: [...]` array in the registry, brackets balanced. */
function registryItems(source) {
  const blocks = []
  for (const match of source.matchAll(/\bitems\s*:\s*/g)) {
    let index = match.index + match[0].length
    if (source[index] !== '[') continue
    const start = index
    let depth = 0
    for (; index < source.length; index++) {
      if (source[index] === '[') depth++
      else if (source[index] === ']' && --depth === 0) break
    }
    blocks.push(source.slice(start, index + 1))
  }
  return blocks
}

// Block comments carry the registry's own example of an item; they are not items.
const registry = read('src/catalog/sections.ts').replace(/\/\*[\s\S]*?\*\//g, '')
const sectionBlocks = registryItems(registry)
const specimens = sectionBlocks.reduce(
  (total, block) => total + (block.match(/\[\s*'[^']+'\s*,\s*'[^']+'\s*\]/g) ?? []).length,
  0,
)
const sections = sectionBlocks.length

if (sections > 0 && specimens > 0) checks++
else fail('src/catalog/sections.ts', 0, 'counts', `the registry did not parse: ${specimens} specimens across ${sections} sections`)

const STATED = [
  { pattern: /\b(\d+)\s+(?:isolated\s+)?specimens?\b/g, label: 'specimen', actual: specimens },
  { pattern: /\b(\d+)\s+sections?\b/g, label: 'section', actual: sections },
]

/**
 * The component table in `README.md`, counted by its rows: that table is what a sentence
 * means by "N components", and it is the list an agent reads before composing. A count of
 * specimens is not a count of components — the table carries the compositions too.
 */
function componentTableRows(text) {
  const header = /^\|\s*Component\s*\|[^\n]*\|$/m.exec(text)
  if (!header) return null
  const [head, rule, ...body] = text.slice(header.index).split('\n')
  if (!head.startsWith('|') || !/^\|\s*-{3}/.test(rule ?? '')) return null
  let count = 0
  for (const line of body) {
    if (!line.startsWith('|')) break
    count++
  }
  return count
}

const components = componentTableRows(read('README.md'))
if (components) checks++
else fail('README.md', 0, 'counts', 'the component table under § Components did not parse, so a stated component count cannot be checked')

if (components) STATED.push({ pattern: /\b(\d+)\s+components?\b/g, label: 'component', actual: components })

// Every doc that states a count is checked, not only the two that used to. A number that
// belongs to another file is how the wrong one survives: the table moved, the sentence did not.
const COUNT_DOCS = [
  'README.md',
  'AGENTS.md',
  'docs/CONVENTIONS.md',
  'docs/ARCHITECTURE.md',
  'docs/API.md',
  'docs/DEPLOYMENT.md',
]

for (const doc of COUNT_DOCS) {
  if (!existsSync(join(ROOT, doc))) {
    fail(doc, 0, 'counts', 'a doc named as a count home does not exist')
    continue
  }
  const text = read(doc)
  for (const statement of STATED) {
    for (const match of text.matchAll(statement.pattern)) {
      if (Number(match[1]) === statement.actual) checks++
      else
        fail(
          doc,
          lineAt(text, match.index),
          'counts',
          `the ${statement.label} count is ${match[1]}; the source has ${statement.actual}`,
        )
    }
  }
}

// ---------------------------------------------------------------------------
// 4. Commands are documented
// ---------------------------------------------------------------------------
const scripts = Object.keys(JSON.parse(read('package.json')).scripts ?? {})
const agentsText = read('AGENTS.md')
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

for (const script of scripts) {
  const entry = INTERNAL[script]
  // Delimited on purpose: `npm run test` must not be satisfied by `npm run test:smoke`, nor
  // by the word "test" inside a sentence — a substring test is a check that cannot fail.
  const command = new RegExp(`npm run ${escapeRe(script)}(?![\\w:-])`)
  const bare = new RegExp('`' + escapeRe(script) + '`')

  if (!entry) {
    if (command.test(agentsText)) checks++
    else fail('AGENTS.md', 0, 'commands', `npm run ${script} is in package.json and not in § Commands`)
  } else if (!entry.bare) {
    checks++
  } else if (bare.test(agentsText) || command.test(agentsText)) {
    checks++
  } else {
    fail('AGENTS.md', 0, 'commands', `${script} is a bare name in INTERNAL and is not named in a code span in § Commands`)
  }
}

for (const script of Object.keys(INTERNAL)) {
  if (scripts.includes(script)) checks++
  else fail('scripts/check-docs.mjs', 0, 'commands', `INTERNAL names ${script}, which package.json no longer has`)
}

// ---------------------------------------------------------------------------
// 5. Budgets
// ---------------------------------------------------------------------------
for (const [doc, budget] of Object.entries(BUDGETS)) {
  if (!existsSync(join(ROOT, doc))) {
    fail(doc, 0, 'budget', 'the budget names a file that does not exist')
    continue
  }
  const size = lines(read(doc))
  if (size <= budget) checks++
  else
    fail(
      doc,
      budget + 1,
      'budget',
      `${size} lines, budget ${budget} — a doc that outgrows its budget is documenting something that belongs in another file`,
    )
}

// ---------------------------------------------------------------------------
// 6. One home per fact
// ---------------------------------------------------------------------------
const prose = [
  'README.md',
  'AGENTS.md',
  ...readdirSync(join(ROOT, 'docs')).filter(isMarkdown).map((name) => `docs/${name}`),
]

for (const { probe, home, fact } of ONE_HOME) {
  const holders = prose.filter((doc) => read(doc).includes(probe))
  if (holders.length === 1 && holders[0] === home) checks++
  else if (holders.length === 0)
    fail(home, 0, 'one-home', `${fact} — ${probe} is in no document, and ${home} is its home`)
  else
    fail(
      holders.filter((doc) => doc !== home).join(', '),
      0,
      'one-home',
      `${fact} — ${probe} is restated here; its home is ${home}`,
    )
}

// ---------------------------------------------------------------------------
// 7. A claim about the code is checked against the code
// ---------------------------------------------------------------------------

/**
 * A rule here is a canary, not a proof: it greps the sentence it knows how to
 * read, so a paraphrase escapes it. That is the point — the failure it catches is
 * the one that happens, a doc left behind when the code moved.
 */

/** The `run:` of every workflow, as one string, for "does any job run this?" checks. */
const workflowFiles = walk('.github/workflows', (path) => /\.ya?ml$/.test(path))
const workflowText = workflowFiles.map(read).join('\n')

// 7a. Every project the documented gate typechecks is typechecked somewhere in CI.
// `npm run build` is `check:tokens && typecheck && vite build`, and `typecheck` names
// four projects; a job that claims to be that gate has to run them all.
const typecheckScript = JSON.parse(read('package.json')).scripts.typecheck ?? ''
for (const match of typecheckScript.matchAll(/-p\s+(\S+\.json)/g)) {
  const project = match[1]
  if (workflowText.includes(`-p ${project}`)) checks++
  else
    fail(
      '.github/workflows',
      0,
      'ci-typecheck',
      `package.json's typecheck runs \`tsc -p ${project}\`; no workflow does, so the build gate is green here and red on main`,
    )
}

// 7b. The `code` filter starts the browser suite, so it has to match the suite's own
// inputs: a PR that edits a spec would otherwise run neither `build` nor `smoke`.
const SMOKE_INPUTS = ['e2e/app.spec.ts', 'e2e/env.ts', 'playwright.config.ts', 'src/App.tsx']
const ciSource = read('.github/workflows/ci.yml')
const codeGroup = (() => {
  const lines = ciSource.split('\n')
  const start = lines.findIndex((line) => line.trim() === 'code=false')
  if (start === -1) return null
  for (const line of lines.slice(start + 1)) {
    const match = /grep -Eq '([^']+)'/.exec(line)
    if (match) return match[1]
    if (/code=true/.test(line)) return null
  }
  return null
})()

if (codeGroup) {
  let pattern
  try {
    pattern = new RegExp(codeGroup)
    checks++
  } catch {
    fail('.github/workflows/ci.yml', 0, 'ci-filter', `the code filter is not a regex: ${codeGroup}`)
  }
  if (pattern) {
    for (const input of SMOKE_INPUTS) {
      if (pattern.test(input)) checks++
      else
        fail(
          '.github/workflows/ci.yml',
          0,
          'ci-filter',
          `${input} starts neither \`build\` nor \`smoke\`: the \`code\` filter does not match it, and it is an input the browser suite runs`,
        )
    }
  }
} else {
  fail('.github/workflows/ci.yml', 0, 'ci-filter', 'the `code` filter could not be read, so nothing can check what starts the browser suite')
}

const apiText = read('docs/API.md')
const architectureText = read('docs/ARCHITECTURE.md')

/** The `Cookie` cell of one row of API.md's auth table. */
function authRow(route) {
  const row = new RegExp(`^\\|\\s*\`GET ${route}\`\\s*\\|([^|]*)\\|`, 'm').exec(apiText)
  return row ? row[1].trim() : null
}

// 7c. The auth table is what a third client codes against: `me` answers whoever
// authenticated, cookie or bearer (the guard reads the bearer first).
{
  const cell = authRow('/api/auth/me')
  if (cell === null) fail('docs/API.md', 0, 'api-auth-me', 'the auth table has no `GET /api/auth/me` row')
  else if (/bearer/i.test(cell)) checks++
  else
    fail(
      'docs/API.md',
      0,
      'api-auth-me',
      `the \`GET /api/auth/me\` row says ${JSON.stringify(cell)}; the route answers \`request.device ?? request.session\`, so a bearer opens it — the row must name it, as the two \`devices\` rows do`,
    )
}

// 7d. The CSRF paragraph gives the reason the API carries no token. It is only true
// while every mutating route is JSON; the uploads take the one body a cross-site form
// can send without a preflight, so the reason has to say what actually stops it.
{
  const mutating = SOURCE_ROOTS.flatMap((dir) => walk(dir, (path) => path.endsWith('routes.ts')))
  const multipart = mutating.filter((path) => read(path).includes('isMultipart()'))
  if (multipart.length === 0) checks++
  else {
    for (const [doc, text, claim] of [
      ['docs/API.md', apiText, 'every mutating route only accepts'],
      ['docs/ARCHITECTURE.md', architectureText, 'JSON-only mutations'],
    ]) {
      if (!text.includes(claim)) checks++
      else
        fail(
          doc,
          lineAt(text, text.indexOf(claim)),
          'api-csrf',
          `"${claim}" is false: ${multipart.join(', ')} accepts multipart, the body a cross-site form sends without a preflight — say that \`SameSite=Lax\` is what withholds the cookie`,
        )
    }
  }
}

// 7e. The catalogue page's promise about `total`, `totalBytes` and the facet is
// unconditional where it is written, and the `sort=reading` plank answers none of them.
{
  const promise = 'the genres the library holds'
  const index = apiText.indexOf(promise)
  if (index === -1) checks++
  else {
    const start = apiText.lastIndexOf('\n\n', index) + 1
    const end = apiText.indexOf('\n\n', index)
    const paragraph = apiText.slice(start, end === -1 ? undefined : end)
    if (/sort=reading/.test(paragraph)) checks++
    else
      fail(
        'docs/API.md',
        lineAt(apiText, index),
        'api-genre',
        `the paragraph promises the genres and the totals unconditionally; \`sort=reading\` answers its own length and an empty facet (ADR-0039) — name the exception`,
      )
  }
}

// 7f. The backlog records the state of the tree: a release bullet that stops seven
// tags behind is a completed step listed as outstanding.
{
  const { version } = JSON.parse(read('package.json'))
  const backlog = read('docs/BACKLOG.md')
  const bullet = /\*\*Cut releases by tag\.\*\*([\s\S]*?)(?:\n- |\n## |\n$)/.exec(backlog)
  if (!bullet) checks++
  else if (bullet[1].includes(`v${version}`)) checks++
  else
    fail(
      'docs/BACKLOG.md',
      lineAt(backlog, bullet.index),
      'backlog-release',
      `this bullet's newest tag is not v${version}, the version in package.json — the record of the release ritual stopped while the tree moved on`,
    )
}

// 7g. `books/` is addressed by the bytes' digest; a cover is addressed by the book's,
// so its name survives a rewrite and the backup recipe's premise has to say so.
{
  const storage = read('server/catalogue/storage.ts')
  const keyedByBookHash = /coverRelativePath\(hash[^)]*\)[^{]*\{[^}]*`covers\/\$\{hash\}/.test(storage)
  const deployment = read('docs/DEPLOYMENT.md')
  /* The recipe attaches one property to both directories, and then leans on it a
     second time with "those files". Both shapes are false for `covers/`. */
  const claims = ['`books/` and `covers/` are content-addressed', 'they are content-addressed']
  if (!keyedByBookHash) checks++
  else {
    let flagged = 0
    for (const claim of claims) {
      let at = deployment.indexOf(claim)
      while (at !== -1) {
        flagged++
        fail(
          'docs/DEPLOYMENT.md',
          lineAt(deployment, at),
          'deploy-covers',
          `"${claim}" — a cover is named by the book hash, not by its own bytes, so \`covers/\` is not content-addressed; the backup recipe leans on that word`,
        )
        at = deployment.indexOf(claim, at + claim.length)
      }
    }
    if (flagged === 0) checks++
  }
}

// 7h. An annotation id is the client's, validated by shape (ADR-0037). A doc that
// promises a version check the route does not perform is a rejected create nobody got.
{
  const routes = read('server/reader/routes.ts')
  const pattern = /const ANNOTATION_ID = '([^']+)'/.exec(routes)?.[1] ?? ''
  const checksVersion = /-4\[0-9a-f\]\{3\}-/i.test(pattern)
  const claim = 'v4 UUID'
  if (checksVersion) checks++
  else {
    const at = apiText.indexOf(claim)
    if (at === -1) checks++
    else
      fail(
        'docs/API.md',
        lineAt(apiText, at),
        'api-annotation-id',
        `the route validates the UUID's shape, not its version (${pattern}), so "${claim}" is a rejection a client cannot rely on`,
      )
  }
}

// 7i. The PWA was retired (ADR-0064): a source comment that still sells the worker as
// what makes an offline open possible describes a capability this client does not have.
{
  const stale = ['a saved book still opens while the server is down', 'the worker is what makes']
  let found = 0
  for (const dir of SOURCE_ROOTS) {
    for (const path of walk(dir, (candidate) => /\.(ts|tsx)$/.test(candidate))) {
      const text = read(path)
      for (const phrase of stale) {
        const at = text.indexOf(phrase)
        if (at === -1) continue
        found++
        fail(
          path,
          lineAt(text, at),
          'source-worker',
          `"${phrase}" describes the service worker ADR-0064 retired — the web client is online-only, and this comment is the reason a reader believes otherwise`,
        )
      }
    }
  }
  if (found === 0) checks++
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
if (failures.length) {
  console.error(`\n${failures.length} docs rule(s) broken:\n`)
  for (const { file, line, rule, detail } of failures) {
    console.error(`  ${file}${line ? `:${line}` : ''}  [${rule}]  ${detail}`)
  }
  console.error('')
  process.exit(1)
}

console.log(`registry: ${specimens} specimens across ${sections} sections`)
console.log(`docs ok: ${checks} checks`)
