/*
 * The few files the shell's own window is made of, and nothing else.
 *
 * The setup screen is a Vite build (`npm run desktop:assets` → `dist-desktop/`)
 * served from the privileged `app://` scheme, so every byte of it passes
 * through this table on the way to the renderer. A pathname here is not a path:
 * it is a URL the renderer asked for, and a renderer talked into asking for
 * `../../desktop.json` is asking for the one thing the app remembers — the
 * address of the owner's server. So the answer is a mapping or a refusal, never
 * a guess at what was meant.
 *
 * Nothing here imports `electron`: the mapping is a pure function of the root
 * and the pathname, which is what lets `node:test` hold the whole refusal table
 * to its word without a window, a display or an asar.
 */
import { extname, resolve, sep } from 'node:path'

/** What `/` means: the app has one document, and this is its name. */
const INDEX = 'index.html'

/**
 * The types this screen is built from, and no other. Vite emits html, css, js
 * and a font; the icons a future build might ship are svg, png and ico. An
 * extension outside the table is refused rather than served with a guessed
 * type: a sniffed type is how an image becomes a script.
 */
const TYPES = new Map<string, string>([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.ico', 'image/x-icon'],
  ['.woff2', 'font/woff2'],
])

/** A file the scheme will serve, and the type it is served as. */
export type Asset = { file: string; type: string }

/**
 * Where `pathname` lives under `root`, or `null` when it is not a name this
 * scheme answers.
 *
 * `root` is the unpacked `dist-desktop/`: inside the asar in a packaged build,
 * the repo directory in a dev run. Both are a plain filesystem path to
 * `node:fs`, which is why nothing here needs to know which one it was given.
 */
export function assetFor(root: string, pathname: string): Asset | null {
  /* The renderer's URL is percent-encoded, so `%2e%2e` is `..` by the time it
     is a path. Decode first, then judge what the path actually says. */
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    /* a lone `%` is not a path, and it is not something to repair either */
    return null
  }

  if (!rooted(decoded)) return null

  /* the leading slash is the root's, not the file's; a second one already
     failed above, so exactly one is removed */
  const relative = decoded.slice(1)
  const name = relative === '' ? INDEX : relative

  /* The checks above are the decision; this is the belt to their braces. A
     path that resolves outside the root is refused however it got here,
     because the cost of being wrong once is the owner's address. */
  const base = resolve(root)
  const file = resolve(base, name)
  if (!file.startsWith(base + sep)) return null

  const type = TYPES.get(extname(file).toLowerCase())
  if (type === undefined) return null

  return { file, type }
}

/**
 * Whether the decoded pathname is one the scheme may answer at all.
 *
 * Each refusal is a way a single path can stop being single: `..` is the
 * segment that walks up, a NUL truncates the string inside `open` (so
 * `index.html\u0000.png` would pass a suffix check and open another file), a
 * second leading slash is how a URL spells an absolute path, and a drive
 * letter is how Windows does.
 */
function rooted(path: string): boolean {
  if (path === '') return false
  if (path.includes('\u0000')) return false
  if (path.includes('..')) return false
  if (!path.startsWith('/') || path.startsWith('//')) return false
  if (/^[a-zA-Z]:/.test(path.slice(1))) return false
  return true
}
