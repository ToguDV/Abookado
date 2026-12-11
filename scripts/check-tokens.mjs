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
const HEX_IN_TSX = /#[0-9A-Fa-f]{6}\b/g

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
for (const file of files) {
  const lines = readFileSync(file, 'utf8').split('\n')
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
}

if (problems.length) {
  console.error(`✖ ${problems.length} value(s) outside the scale:\n\n${problems.join('\n')}\n`)
  process.exit(1)
}

console.log('✔ type, motion, layers and colors come from the tokens')
