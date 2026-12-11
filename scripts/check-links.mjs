#!/usr/bin/env node
/*
 * Link guard: fails when a relative link in a Markdown file points at nothing.
 *
 *   node scripts/check-links.mjs
 *
 * Deliberately dependency-free and shallow: it verifies that the target file or
 * directory exists. It does not verify heading anchors — those change far more
 * often than files and a noisy check gets ignored.
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'dist-preview', '.vite'])

/** Every .md file we own, as a path relative to the repo root. */
function markdownFiles(dir = ROOT, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      markdownFiles(join(dir, entry.name), out)
    } else if (entry.name.endsWith('.md')) {
      out.push(join(dir, entry.name))
    }
  }
  return out
}

/** Fenced code blocks are not prose: a `[text](target)` example is not a link. */
function stripFences(text) {
  return text.replace(/^ {0,3}(```|~~~)[\s\S]*?^ {0,3}\1/gm, '')
}

const LINK = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g

let checked = 0
const broken = []

for (const file of markdownFiles()) {
  const text = stripFences(readFileSync(file, 'utf8'))
  const relFile = relative(ROOT, file)

  for (const match of text.matchAll(LINK)) {
    const target = match[1]

    // external, mail, anchors and absolute paths are out of scope
    if (/^(https?:|mailto:|tel:|#|\/)/i.test(target)) continue

    const withoutAnchor = decodeURIComponent(target.split('#')[0])
    if (!withoutAnchor) continue

    checked++
    const resolved = resolve(dirname(file), withoutAnchor)
    if (!existsSync(resolved)) {
      broken.push(`${relFile} → ${target}`)
      continue
    }
    // a link to a directory must point at a real one
    if (!statSync(resolved).isDirectory() && !statSync(resolved).isFile()) {
      broken.push(`${relFile} → ${target} (not a file)`)
    }
  }
}

if (broken.length) {
  console.error(`\n${broken.length} broken link(s) out of ${checked} checked:\n`)
  for (const item of broken) console.error(`  ${item}`)
  console.error('')
  process.exit(1)
}

console.log(`links ok: ${checked} relative links across ${markdownFiles().length} markdown files`)
