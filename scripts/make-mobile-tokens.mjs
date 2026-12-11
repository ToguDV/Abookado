#!/usr/bin/env node
/*
 * Design tokens for the Android client, generated from the one visual system
 * the repository already has — nothing here is a second source of truth.
 *
 *   npm run tokens:mobile          regenerate mobile/theme/tokens.ts
 *   npm run tokens:mobile:check    fail when the committed file has drifted
 *
 * Inputs, read on every run:
 *
 * - `src/lib/palette.json` — the five brand colours, never retyped.
 * - `src/index.css` — the semantic surfaces and ink of `:root` and `.dark`
 *   (RGB triplets, converted to the hex React Native needs), plus the reading
 *   themes, which are "objects" and keep their colour in both modes.
 * - `tailwind.config.js` — the "object" colours, the line-height ratios of the
 *   type scale, tracking, durations and layers.
 *
 * The mobile type scale is the px translation of the sheet's semantic scale:
 * the same line-height ratio per token, the sizes raised one or two steps so a
 * phone held at arm's length reads like a desktop at a desk. It is a table, not
 * a computed scale, because a 14 px body next to a 22 px display is a desktop
 * pairing — 15 and 36 are the phone's. 12 px stays the floor (a generation with
 * a smaller step throws instead of writing the file).
 *
 * tracking is in em, the unit the sheet writes: React Native's `letterSpacing`
 * is in px, so a component multiplies the token by the font size it applies.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const PALETTE_FILE = `${ROOT}src/lib/palette.json`
const CSS_FILE = `${ROOT}src/index.css`
const TAILWIND_FILE = `${ROOT}tailwind.config.js`
const TOKENS_FILE = `${ROOT}mobile/theme/tokens.ts`

/** 12 px is the floor for every type size, on every client. */
const TYPE_FLOOR = 12

/**
 * The sheet's semantic scale, translated to phone px. Order is the sheet's,
 * smallest last: the generated object reads like the README table.
 */
const MOBILE_TYPE = [
  ['hero', 44],
  ['display', 36],
  ['headline', 30],
  ['subtitle', 24],
  ['title', 20],
  ['lead', 18],
  ['title-sm', 16],
  ['body', 15],
  ['meta', 13],
  ['caption', 12],
  ['eyebrow', 12],
]

/** Spacing: the steps the sheet uses, in px, from a hairline gap to a stage. */
const MOBILE_SPACE = [
  ['xs', 4],
  ['sm', 8],
  ['md', 12],
  ['lg', 16],
  ['xl', 20],
  ['2xl', 24],
  ['3xl', 32],
  ['4xl', 40],
  ['5xl', 48],
  ['6xl', 56],
  ['7xl', 64],
]

/** Corners: the sheet's rounded-md … rounded-full, as numbers. */
const MOBILE_RADIUS = [
  ['sm', 4],
  ['md', 8],
  ['lg', 12],
  ['xl', 16],
  ['2xl', 24],
  ['full', 999],
]

/** A hairline is a platform fact, not a token: these are the two the design uses. */
const MOBILE_BORDER_WIDTH = [
  ['thin', 1],
  ['thick', 2],
]

const read = (file) => readFileSync(file, 'utf8')

/** The block that starts with `selector` (its own line), brace-matched. */
function cssBlock(css, selector) {
  const start = css.search(new RegExp(`(^|\\n)\\s*${selector.replace('.', '\\.')}\\s*\\{`))
  if (start === -1) throw new Error(`src/index.css has no ${selector} block`)

  let depth = 0
  for (let index = css.indexOf('{', start); index < css.length; index += 1) {
    if (css[index] === '{') depth += 1
    if (css[index] === '}') {
      depth -= 1
      if (depth === 0) return css.slice(css.indexOf('{', start) + 1, index)
    }
  }

  throw new Error(`the ${selector} block in src/index.css is not closed`)
}

/** Every `--name: value;` of a block, in declaration order. */
function cssVariables(block) {
  const variables = new Map()

  for (const match of block.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    variables.set(match[1], match[2].trim())
  }

  return variables
}

/** `237 233 222` (the CSS form) and `#FAF8F1` both become one hex string. */
function toHex(value) {
  const triplet = /^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})$/.exec(value)
  if (triplet) {
    const [red, green, blue] = triplet.slice(1).map(Number)
    return `#${[red, green, blue].map((part) => part.toString(16).padStart(2, '0')).join('')}`.toUpperCase()
  }

  return /^#[0-9a-f]{6}$/i.test(value) ? value.toUpperCase() : null
}

/** `'0.18em'` → `0.18`; tracking is stored in em, as the sheet writes it. */
function em(value) {
  const number = Number(String(value).replace(/em$/, ''))
  if (!Number.isFinite(number)) throw new Error(`tracking "${value}" is not an em value`)
  return number
}

/** `'200ms'` → `200`. */
function milliseconds(value) {
  const number = Number(String(value).replace(/ms$/, ''))
  if (!Number.isFinite(number)) throw new Error(`duration "${value}" is not a millisecond value`)
  return number
}

const palette = JSON.parse(read(PALETTE_FILE))
const css = read(CSS_FILE)
const config = (await import(pathToFileURL(TAILWIND_FILE).href)).default

/* --------------------------------------------------------------- colours -- */

const lightVariables = cssVariables(cssBlock(css, ':root'))
const darkVariables = cssVariables(cssBlock(css, '.dark'))

const light = {}
const readingThemes = {}

for (const [name, value] of lightVariables) {
  const hex = toHex(value)

  /* the reading themes are objects, like covers: one palette, both modes */
  const reading = /^reader-([a-z]+)-(bg|ink|accent)$/.exec(name)
  if (reading) {
    if (hex) {
      readingThemes[reading[1]] ??= {}
      readingThemes[reading[1]][reading[2]] = hex
    }
    continue
  }

  /* `--focus: rgb(var(--accent))` is a reference, not a colour of its own */
  if (hex) light[name] = hex
}

/* `.dark` overrides a subset of the same names; the rest are inherited */
const dark = { ...light }
for (const [name, value] of darkVariables) {
  const hex = toHex(value)
  if (hex) dark[name] = hex
}

for (const name of Object.keys(light)) {
  if (!(name in dark)) throw new Error(`--${name} has no dark value`)
}
if (Object.keys(light).length < 16) {
  throw new Error('the semantic palette lost tokens: check the :root block of src/index.css')
}

/* "objects": spines, covers and pages keep their colour in both themes */
const objects = {}
for (const [name, value] of Object.entries(config.theme.extend.colors)) {
  /* the brand palette is exported on its own, from palette.json */
  if (name in palette) continue
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) continue
  objects[name] = value.toUpperCase()
}
if (Object.values(readingThemes).length > 0) objects.reader = readingThemes

/* ------------------------------------------------------------------ type -- */

const sheetType = { ...config.theme.fontSize, ...config.theme.extend.fontSize }
const type = {}

for (const [name, fontSize] of MOBILE_TYPE) {
  const sheet = sheetType[name]
  if (!sheet) throw new Error(`tailwind.config.js has no "${name}" type token`)
  if (fontSize < TYPE_FLOOR) throw new Error(`"${name}" is ${fontSize}px, under the ${TYPE_FLOOR}px floor`)

  const ratio = Number(sheet[1]?.lineHeight)
  if (!Number.isFinite(ratio)) throw new Error(`the "${name}" type token has no line-height ratio`)

  type[name] = { fontSize, lineHeight: Math.round(fontSize * ratio) }
}

/* ------------------------------------------------------------- the rest -- */

const tracking = {}
for (const [name, value] of Object.entries(config.theme.extend.letterSpacing)) {
  tracking[name] = em(value)
}

const duration = {}
for (const [name, value] of Object.entries(config.theme.extend.transitionDuration)) {
  duration[name] = milliseconds(value)
}

const z = {}
for (const [name, value] of Object.entries(config.theme.extend.zIndex)) {
  z[name] = Number(value)
}

const space = Object.fromEntries(MOBILE_SPACE)
const radius = Object.fromEntries(MOBILE_RADIUS)
const borderWidth = Object.fromEntries(MOBILE_BORDER_WIDTH)

/* ---------------------------------------------------------------- output -- */

const literal = (value) => JSON.stringify(value, null, 2)

const lines = [
  '/*',
  ' * generated by scripts/make-mobile-tokens.mjs — do not edit',
  ' *',
  ' * The Android client reads the same visual system as the sheet: colours from',
  ' * src/index.css, brand from src/lib/palette.json, objects and timing from',
  ' * tailwind.config.js. Regenerate with `npm run tokens:mobile`; the check',
  ' * (`npm run tokens:mobile:check`) fails when this file drifts from the design.',
  ' *',
  " * The mobile type scale is the sheet's semantic scale translated to phone px:",
  ' * one line-height ratio per token, sizes raised for a hand-held screen, 12 px',
  ' * the floor. `tracking` is in em — React Native wants px, so multiply by the',
  ' * font size: `letterSpacing: tracking.eyebrow * type.eyebrow.fontSize`.',
  ' */',
  '',
  `export const brand = ${literal(palette)} as const`,
  '',
  `export const colors = ${literal({ light, dark })} as const`,
  '',
  `export const objects = ${literal(objects)} as const`,
  '',
  `export const type = ${literal(type)} as const`,
  '',
  `export const tracking = ${literal(tracking)} as const`,
  '',
  `export const space = ${literal(space)} as const`,
  '',
  `export const radius = ${literal(radius)} as const`,
  '',
  `export const borderWidth = ${literal(borderWidth)} as const`,
  '',
  `export const duration = ${literal(duration)} as const`,
  '',
  `export const z = ${literal(z)} as const`,
  '',
  "export type ThemeMode = 'light' | 'dark'",
  'export type ThemeColors = (typeof colors)[ThemeMode]',
  'export type ColorToken = keyof typeof colors.light',
  'export type TypeToken = keyof typeof type',
  'export type SpaceToken = keyof typeof space',
  'export type RadiusToken = keyof typeof radius',
  '',
]

const generated = lines.join('\n')

if (process.argv.includes('--check')) {
  let committed
  try {
    committed = read(TOKENS_FILE)
  } catch {
    console.error('✖ mobile/theme/tokens.ts is missing: run `npm run tokens:mobile`')
    process.exit(1)
  }

  if (committed !== generated) {
    console.error(
      '✖ mobile/theme/tokens.ts is out of date with src/index.css, src/lib/palette.json or\n' +
        '  tailwind.config.js: run `npm run tokens:mobile` and commit the result',
    )
    process.exit(1)
  }

  console.log('✔ mobile/theme/tokens.ts matches the design tokens')
  process.exit(0)
}

mkdirSync(dirname(TOKENS_FILE), { recursive: true })
writeFileSync(TOKENS_FILE, generated)
console.log(`✔ mobile/theme/tokens.ts — ${Object.keys(light).length} colours, ${Object.keys(type).length} type steps`)
