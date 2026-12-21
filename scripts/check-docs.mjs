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
 *   7. A document's claim about the code is checked against the code, in eleven
 *      checks: the CI jobs run the suites and projects they say they run, the wire
 *      contract's sentences hold for every route that exists, and a retired
 *      mechanism is not described as a live one.
 *
 * Deliberately dependency-free — `node:` imports only — because the `docs` CI job runs
 * it without `npm ci`. It is not part of `npm run build`: the build job runs on code
 * changes and this job on Markdown plus every non-Markdown input the guard reads — the
 * source tree, the workflows, the script table in `package.json`, the registry it counts
 * and the checker scripts. The guard needs the source tree, which the docs job checks out
 * anyway.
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
  { probe: "pragma('integrity_check')", home: 'docs/DEPLOYMENT.md', fact: 'the backup verification' },
  { probe: '## Known gaps', home: 'docs/ARCHITECTURE.md', fact: 'the numbered gap list' },
]

/** Directories never walked: build output, installs, and generated native code. */
const SKIP_DIRS = new Set(['node_modules', '.git', '.tmp', 'build'])
const SKIP_PATHS = new Set()
const SOURCE_ROOTS = ['src', 'app', 'server', 'shared', 'electron', 'scripts', 'e2e', 'desktop', 'public']
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs', '.json', '.yml', '.html']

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
  ...walk('public', isMarkdown),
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
 * Eleven checks, each one a sentence this repository states and a place the code
 * answers it. A rule here is a canary, not a proof: it reads the shape of the
 * sentence it knows, so a paraphrase escapes it. Two things are deliberately
 * avoided, because a guard that cries wolf gets switched off:
 *
 *   - no rule greps for the *absence* of an exact phrase. It locates the
 *     paragraph that carries the claim and asks what that paragraph says, so a
 *     re-wrap, a synonym or a rewrite in another order still reads.
 *   - a rule that cannot find what it checks fails loudly at `checks++`'s
 *     expense (the count drops, the message says what went missing) rather
 *     than passing quietly. A rule that silently cannot fail guards nothing.
 */

const ciFile = '.github/workflows/ci.yml'
const workflowFiles = walk('.github/workflows', (path) => /\.ya?ml$/.test(path))
const workflowText = workflowFiles.map(read).join('\n')
const packageJson = JSON.parse(read('package.json'))
const apiText = read('docs/API.md')
const architectureText = read('docs/ARCHITECTURE.md')

/** The paragraph around `index`, delimited by blank lines. */
function paragraphAt(text, index) {
  const start = text.lastIndexOf('\n\n', index) + 1
  const end = text.indexOf('\n\n', index)
  return text.slice(start, end === -1 ? text.length : end)
}

/** The hunk every registered route that accepts a multipart body sits in. */
const multipartFiles = SOURCE_ROOTS.flatMap((dir) =>
  walk(dir, (path) => (path.endsWith('.ts') || path.endsWith('.tsx')) && !path.endsWith('.test.ts')),
).filter((path) => read(path).includes('isMultipart()'))

// 7a. Every project the documented gate typechecks is typechecked somewhere in
// CI. `npm run build` is `check:tokens && typecheck && vite build`; a job that
// claims to be that gate has to run every project the script names, including
// the default one (`tsc --noEmit`, which has no `-p` to match).
{
  const typecheck = packageJson.scripts.typecheck ?? ''
  const projects = [...new Set([...typecheck.matchAll(/\btsconfig[\w.-]*\.json\b/g)].map((match) => match[0]))]

  if (!/^tsc --noEmit$|tsc --noEmit(?: &&|$)/.test(typecheck.trim())) checks++
  else if (/tsc\s+--noEmit/.test(workflowText)) checks++
  else
    fail(
      ciFile,
      0,
      'ci-typecheck',
      "package.json's typecheck runs `tsc --noEmit` (the default project); no workflow does",
    )

  for (const project of projects) {
    if (workflowText.includes(project)) checks++
    else
      fail(
        ciFile,
        0,
        'ci-typecheck',
        `package.json's typecheck runs \`tsc -p ${project}\`; no workflow names it, so the build gate is green here and red on main`,
      )
  }
}

// 7b. The `code` filter starts the browser suite, so it has to match the suite's
// own inputs and an ordinary file in each tree the documentation lists — a
// filter narrowed to the four names a test happens to check would satisfy a
// shorter rule. And the jobs have to be wired to that filter at all.
{
  const ciLines = read(ciFile).split('\n')
  const from = ciLines.findIndex((line) => line.trim() === 'code=false')
  const group = (() => {
    if (from === -1) return null
    for (const line of ciLines.slice(from + 1)) {
      const trimmed = line.trim()
      if (trimmed.startsWith('#')) continue
      const match = /grep -Eq '([^']+)'/.exec(trimmed)
      if (match) return match[1]
      if (/^code=true/.test(trimmed)) return null
    }
    return null
  })()

  const SUITE_INPUTS = [
    'e2e/app.spec.ts',
    'e2e/env.ts',
    'playwright.config.ts',
    'src/components/Shelf.tsx',
    'app/screens/LibraryScreen.tsx',
    'server/app.ts',
    'shared/books.ts',
  ]

  if (!group) {
    fail(ciFile, 0, 'ci-filter', 'the `code` filter could not be read, so nothing can check what starts the browser suite')
  } else {
    let pattern = null
    try {
      pattern = new RegExp(group)
      checks++
    } catch {
      fail(ciFile, 0, 'ci-filter', `the code filter is not a regex: ${group}`)
    }
    if (pattern) {
      for (const input of SUITE_INPUTS) {
        if (pattern.test(input)) checks++
        else
          fail(
            ciFile,
            0,
            'ci-filter',
            `${input} starts neither \`build\` nor \`smoke\`: the \`code\` filter does not match it, and it is an input of a suite CI is meant to run`,
          )
      }
    }
  }

  /* the filter is only worth reading if the job is wired to it */
  const smokeAt = ciLines.findIndex((line) => line.trim() === 'smoke:')
  const smokeJob = smokeAt === -1 ? '' : ciLines.slice(smokeAt, smokeAt + 12).join('\n')
  if (/^\s*if:\s*needs\.changes\.outputs\.code\s*==\s*'true'/m.test(smokeJob)) checks++
  else
    fail(
      ciFile,
      0,
      'ci-filter',
      'the `smoke` job is not gated on the `code` filter, so the suite that filter selects never runs',
    )
}

// 7c. The auth table is what a third client codes against, and there is now exactly
// one credential: the session cookie. The `me` row has to exist, and the table must
// not sell the device bearer token ADR-0095 retired as something a client can send.
{
  const row = /^\|\s*`?GET \/api\/auth\/me`?\s*\|.*$/m.exec(apiText)
  if (!row) fail('docs/API.md', 0, 'api-auth-me', 'the auth table has no `GET /api/auth/me` row')
  else checks++

  const retired = /Authorization: Bearer|ldt_|\/api\/auth\/device/i.exec(apiText)
  if (!retired) checks++
  else
    fail(
      'docs/API.md',
      lineAt(apiText, retired.index),
      'api-auth-me',
      `${JSON.stringify(retired[0])} is a device credential ADR-0095 retired: the guard authenticates the session cookie alone, so the document must not offer a bearer`,
    )
}

// 7d. The CSRF paragraph gives the reason the API carries no token. While any
// route accepts a multipart body — the one a cross-site form sends without a
// preflight — that paragraph has to name the exception, or it argues from a
// protection the route does not have.
{
  if (multipartFiles.length === 0) checks++
  else {
    for (const [doc, text] of [
      ['docs/API.md', apiText],
      ['docs/ARCHITECTURE.md', architectureText],
    ]) {
      const at = text.indexOf('CSRF')
      if (at === -1) {
        fail(doc, 0, 'api-csrf', `no CSRF paragraph is left, while ${multipartFiles.length} route file(s) accept multipart — the document no longer says what stops a cross-site write`)
        continue
      }
      const paragraph = paragraphAt(text, at)
      if (/multipart/i.test(paragraph)) checks++
      else
        fail(
          doc,
          lineAt(text, at),
          'api-csrf',
          `${multipartFiles.join(', ')} accept multipart, the body a cross-site form sends without a preflight — the CSRF paragraph must name that exception and say \`SameSite=Lax\` is what withholds the cookie`,
        )
    }
  }
}

// 7e. The catalogue page's promise about `total`, `totalBytes` and the facet
// needs its `sort=reading` exception; the rail answers its own length and an
// empty facet rather than pay for the library-wide count (ADR-0039).
{
  const promise = 'the genres the library holds'
  const index = apiText.indexOf(promise)
  if (index === -1) checks++
  /* a window, not a paragraph: re-wrapping prose must not red the build */
  else if (/sort=reading/.test(apiText.slice(index, index + 800))) checks++
  else
    fail(
      'docs/API.md',
      lineAt(apiText, index),
      'api-genre',
      'the promise about the genres and the totals is unconditional here; `sort=reading` answers its own length and an empty facet (ADR-0039) — name the exception',
    )
}

// 7f. The backlog records the state of the tree. The release record is the
// sentence a per-release ritual updates, so it must reach the version in
// package.json; a record that stops short is a release nobody wrote down.
{
  const { version } = packageJson
  const backlog = read('docs/BACKLOG.md')
  const manual = /## Manual — needs the owner's hand\n([\s\S]*?)(?=\n## )/.exec(backlog)
  if (!manual) checks++
  else if (manual[1].includes(`through v${version}`)) checks++
  else
    fail(
      'docs/BACKLOG.md',
      lineAt(backlog, manual.index),
      'backlog-release',
      `the release record must read "through v${version}", the version in package.json — a record that stops short is a completed release listed as outstanding`,
    )
}

// 7g. `books/` is addressed by the bytes' digest; a cover is addressed by the
// book's, so its bytes change under a fixed name and the backup recipe's
// premise must not attach content-addressing to both directories.
{
  const deployment = read('docs/DEPLOYMENT.md')
  const lines = deployment.split('\n')
  let flagged = 0
  lines.forEach((line, index) => {
    if (!/content-addressed/i.test(line) || !/covers\//.test(line)) return
    /* a sentence may say what is true — that only books are content-addressed */
    if (/\b(?:only|not|unlike|whereas)\b/i.test(line)) return
    flagged++
    fail(
      'docs/DEPLOYMENT.md',
      index + 1,
      'deploy-covers',
      'a cover is named by the book hash, not by its own bytes, so `covers/` is not content-addressed; the backup recipe leans on that word',
    )
  })
  if (flagged === 0) checks++
}

// 7h. An annotation id is the client's, validated by shape (ADR-0037). A 400
// documented as a version check the route does not perform is a rejection a
// client cannot rely on.
{
  const routes = read('server/reader/routes.ts')
  const pattern = /const ANNOTATION_ID = '([^']+)'/.exec(routes)?.[1] ?? ''
  const checksVersion = /-4\[0-9a-f\]\{3\}-/i.test(pattern)
  if (checksVersion) checks++
  else {
    let flagged = 0
    apiText.split('\n').forEach((line, index) => {
      if (!/invalid_request/.test(line) || !/\bv4\b/.test(line)) return
      flagged++
      fail(
        'docs/API.md',
        index + 1,
        'api-annotation-id',
        `the route validates the UUID's shape, not its version (${pattern}), so a "v4" rejection is one a client cannot rely on`,
      )
    })
    if (flagged === 0) checks++

    /* The definition has a second home, and it is the binding one: the paragraph
     * that spells the pattern out has to say the check is on the shape. Naming
     * the version there is the same false promise in a louder place. */
    const conventionsPath = 'docs/CONVENTIONS.md'
    const conventions = read(conventionsPath)
    const shape = conventions.indexOf('^[0-9a-f]{8}-')
    if (shape === -1) {
      fail(conventionsPath, 0, 'api-annotation-id', 'the annotation id pattern is no longer defined anywhere, so nothing says what the route accepts')
    } else if (/\bshape\b/i.test(paragraphAt(conventions, shape))) checks++
    else
      fail(
        conventionsPath,
        lineAt(conventions, shape),
        'api-annotation-id',
        `the route validates the UUID's shape, not its version (${pattern}) — this paragraph states the pattern, so it must say the check is on the shape`,
      )
  }
}

// 7i. The PWA was retired (ADR-0064): a comment in the web client or the shell
// that still sells the worker as what makes an offline open possible describes a
// capability this client does not have — and since ADR-0095 there is no other
// client whose offline store could make the sentence true.
{
  const stale = ['a saved book still opens while the server is down', 'the worker is what makes']
  const staleClaim = /service worker|worker's (?:cover )?cache|worker claims|no worker registers/i
  const retirement = /\bretired\b|\bsuperseded\b|ADR-0064|ADR-0095/i
  let found = 0
  for (const dir of SOURCE_ROOTS) {
    for (const path of walk(dir, (candidate) => /\.(ts|tsx)$/.test(candidate))) {
      const lines = read(path).split('\n')
      lines.forEach((line, index) => {
        if (retirement.test(line)) return
        const phrase = stale.find((candidate) => line.includes(candidate)) ?? line.match(staleClaim)?.[0]
        if (!phrase) return
        found++
        fail(
          path,
          index + 1,
          'source-worker',
          `"${phrase}" describes the service worker ADR-0064 retired — the web client is online-only, and this comment is the reason a reader believes otherwise`,
        )
      })
    }
  }
  if (found === 0) checks++
}

// 7j. The cover route's `?w=` promise is the width it paints, not a promise to
// enlarge: a jacket already narrower than the rung is returned byte for byte
// with its own type, and one that does not decode is served as stored
// (ADR-0053). Promising only "rendered at that width" would have a client or
// its test expect an upscaled 448 px jacket from a 120 px one.
{
  const promise = 'cover?w='
  const index = apiText.indexOf(promise)
  if (index === -1) checks++
  else if (
    /never\s+enlarged|not\s+(?:enlarged|upscaled)|narrower\s+than\s+the\s+rung|smaller\s+than\s+the\s+rung|byte\s+for\s+byte/i.test(
      paragraphAt(apiText, index),
    )
  )
    checks++
  else
    fail(
      'docs/API.md',
      lineAt(apiText, index),
      'api-cover-enlarged',
      'the `?w=` promise says the jacket is rendered at that width; it is never enlarged — a jacket already narrower than the rung is returned byte for byte with its own type (ADR-0053) — name the never-enlarged exception',
    )
}

// 7k. The annotation create's `409 deleted` refuses a create the route cannot
// prove is strictly newer than the tombstone: captured at or before the
// tombstone, with no capture time, or with a capture clamped past the 24 h skew
// all answer 409 (ADR-0040, ADR-0082). "A tombstone newer than this create"
// describes a narrower refusal the route does not perform.
{
  const promise = '409 {"error":"deleted"}'
  const index = apiText.indexOf(promise)
  if (index === -1) checks++
  else {
    const paragraph = paragraphAt(apiText, index)
    const strict = /strictly\s+newer|at\s+or\s+before|not\s+newer|cannot\s+beat|cannot\s+prove/i.test(paragraph)
    const capture = /no\s+capture|captured?\s+at\s+or\s+before|without\s+a\s+capture|clamped|skew|uncaptured/i.test(paragraph)
    if (strict && capture && /\bADR-0082\b/.test(paragraph)) checks++
    else
      fail(
        'docs/API.md',
        lineAt(apiText, index),
        'api-annotation-tombstone',
        'the `409 deleted` rule must say the create has to be strictly newer than the tombstone and name the uncaptured or skewed-capture cases (ADR-0040, ADR-0082)',
      )
  }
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
