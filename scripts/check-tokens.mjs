#!/usr/bin/env node
/*
 * Token guard: fails when hand-written type, motion, layers or color creep back
 * into the components. The scale lives in tailwind.config.js.
 *
 *   npm run check:tokens
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
/* `desktop/` is the desktop shell's screen, `dist-desktop/` its build: a shell
   with its own type scale would be a second visual system */
const TARGETS = ['src', 'app', 'desktop', 'index.html', 'components/index.html']

const RULES = [
  [/\btext-\[[^\]]*(px|cq|rem|em)[^\]]*\]/g, 'arbitrary text size → use a token (text-eyebrow, text-body…)'],
  [/text-\[clamp\(/g, 'arbitrary clamp size → add a token in tailwind.config.js'],
  [/\btext-(xs|sm|base|lg|xl|2xl|3xl|4xl)\b/g, 'the default ramp is disabled → use the semantic tokens'],
  [/\btracking-\[/g, 'arbitrary tracking → tracking-snug/tight/caps/eyebrow/index…'],
  [/\bleading-\[/g, 'arbitrary line-height → leading-flat/display/heading/body'],
  [/\bduration-\[?\d/g, 'arbitrary duration → duration-fast/base/slow'],
  [/\bz-\[?\d/g, 'arbitrary z-index → z-header/popover/overlay'],
  [/\bshadow-\[/g, 'arbitrary shadow → shadow-soft/lift/book/page/shelf…'],
  [/\b(text|bg|border|ring)-\[#/g, 'inline hex color → use a color token'],
  [/\baspect-\[/g, 'arbitrary aspect-ratio → aspect-paper / aspect-cover'],
]

/* stray hex in components: the palette lives in src/lib/palette.json */
const HEX_IN_TSX = /#[0-9A-Fa-f]{3,8}\b/g

/*
 * Reading themes are objects, like covers and spines: the preview a reader
 * picks from must paint from the mode-invariant `--reader-*` tokens, never from
 * a surface token `.dark` redefines, or the swatch shows a page the reader will
 * not paint. A declaration is not a line rule, so the blocks are scanned whole.
 */
const READER_PREVIEW_BLOCK = /\.reader-preview-[a-z-]+\s*\{[^}]*\}/g
const MODE_VARYING_TOKEN = /var\(--(?!reader-)/g

/*
 * The Android client has its own file set and its own rules, because its
 * tokens are a generated TypeScript module rather than Tailwind classes. The
 * generated module is the one file where a colour literal may live; a screen
 * imports the token it needs. `app.json` is configuration (the launcher icon's
 * colour), not a component.
 */
const MOBILE_TARGET = 'mobile'
const MOBILE_EXTENSIONS = /\.(ts|tsx)$/
const MOBILE_SKIP_DIRECTORIES = new Set(['node_modules', '.expo', 'android', 'ios', 'dist'])
const MOBILE_SKIP_FILES = new Set(['theme/tokens.ts'])

const MOBILE_RULES = [
  [/#[0-9A-Fa-f]{3,8}\b/g, 'inline hex → import the colour from theme/tokens.ts'],
  [/\[\s*\d+(?:\.\d+)?px\s*\]/g, 'px literal → a token from theme/tokens.ts'],
  [/\btext-\[/g, 'arbitrary text size → type.token from theme/tokens.ts'],
  [/\bshadow-\[/g, 'arbitrary shadow → a shadow token in theme/tokens.ts'],
  [/\b(fontSize|lineHeight):\s*\d/g, 'hand-written type size → type.token.fontSize / .lineHeight'],
]

function walkMobile(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      return MOBILE_SKIP_DIRECTORIES.has(entry.name) ? [] : walkMobile(path)
    }
    return MOBILE_EXTENSIONS.test(entry.name) ? [path] : []
  })
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return walk(path)
    return /\.(tsx?|css)$/.test(entry.name) ? [path] : []
  })
}

const files = TARGETS.flatMap((target) => {
  const path = join(ROOT, target)
  try {
    return statSync(path).isDirectory() ? walk(path) : [path]
  } catch {
    return []
  }
})

const problems = []

function checkReaderPreviews(file, source) {
  for (const match of source.matchAll(READER_PREVIEW_BLOCK)) {
    const offending = match[0].split('\n').find((line) => MODE_VARYING_TOKEN.test(line))
    MODE_VARYING_TOKEN.lastIndex = 0
    if (!offending) continue

    const line = source.slice(0, match.index).split('\n').length
    const selector = match[0].match(/\.reader-preview-[a-z-]+/)[0]
    problems.push(
      `${file.replace(ROOT, '')}:${line}  ${selector} paints from a mode-varying token → var(--reader-<theme>-bg/ink)\n    ${offending.trim()}`,
    )
  }
}

for (const file of files) {
  const source = readFileSync(file, 'utf8')
  const lines = source.split('\n')
  lines.forEach((line, index) => {
    for (const [pattern, message] of RULES) {
      if (pattern.test(line)) {
        problems.push(`${file.replace(ROOT, '')}:${index + 1}  ${message}\n    ${line.trim()}`)
      }
      pattern.lastIndex = 0
    }
    if (file.endsWith('.tsx') && HEX_IN_TSX.test(line)) {
      problems.push(`${file.replace(ROOT, '')}:${index + 1}  inline hex → src/lib/palette.json\n    ${line.trim()}`)
      HEX_IN_TSX.lastIndex = 0
    }
  })

  if (file.endsWith('.css')) checkReaderPreviews(file, source)
}

const mobileRoot = join(ROOT, MOBILE_TARGET)
const mobileFiles = (() => {
  try {
    return statSync(mobileRoot).isDirectory() ? walkMobile(mobileRoot) : []
  } catch {
    return []
  }
})()

for (const file of mobileFiles) {
  const relative = file.slice(mobileRoot.length + 1).replace(/\\/g, '/')
  if (MOBILE_SKIP_FILES.has(relative)) continue

  readFileSync(file, 'utf8')
    .split('\n')
    .forEach((line, index) => {
      for (const [pattern, message] of MOBILE_RULES) {
        if (pattern.test(line)) {
          problems.push(`${file.replace(ROOT, '')}:${index + 1}  ${message}\n    ${line.trim()}`)
        }
        pattern.lastIndex = 0
      }
    })
}

if (problems.length) {
  console.error(`✖ ${problems.length} value(s) outside the scale:\n\n${problems.join('\n')}\n`)
  process.exit(1)
}

console.log('✔ type, motion, layers and colors come from the tokens')
