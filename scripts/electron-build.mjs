#!/usr/bin/env node
/*
 * The shell process, compiled: `electron/` in TypeScript, out as CommonJS.
 *
 * Two entries, one build. The main process and its preload are two halves of a
 * single contract (`window.libraryDesktop`), so a run that shipped one of them
 * and not the other would be a window that can talk to nothing — they are
 * bundled together and always land together.
 *
 * CommonJS, not ESM, because `package.json` says `"type": "module"`: an ESM
 * bundle would need `.mjs`, and Electron loads the preload through `require`.
 * `.cjs` is the one extension both entries can be.
 *
 * `electron` itself stays external — it is the binary's own module, handed to
 * the bundle by the runtime, never a file to inline.
 *
 *   npm run desktop:bundle                    # once, into dist-electron/
 *   node scripts/electron-build.mjs --watch   # the dev loop, rebuilding on save
 */
import { context, build } from 'esbuild'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const outdir = resolve(root, 'dist-electron')
const watching = process.argv.includes('--watch')

const options = {
  entryPoints: [resolve(root, 'electron/main.ts'), resolve(root, 'electron/preload.ts')],
  outdir,
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  /* A dev-loop stack should name a line in `electron/`; a packaged build ships
     without maps, the way a release should. */
  sourcemap: watching ? 'linked' : false,
  logLevel: 'error',
}

let startedAt = 0

/** Says what happened, in the same `desktop:` voice as scripts/desktop-dev.mjs. */
const report = {
  name: 'report',
  setup(builder) {
    builder.onStart(() => {
      startedAt = Date.now()
    })
    builder.onEnd((result) => {
      /* esbuild has already printed the offending file and line */
      if (result.errors.length) {
        console.error(`desktop: the shell did not bundle (${result.errors.length} error(s))`)
        return
      }
      console.log(`desktop: main + preload bundled in ${Date.now() - startedAt} ms`)
    })
  },
}

if (watching) {
  /* A failed build in the dev loop is not fatal: the next save is the fix, and
     exiting here would take the watch down with the typo. */
  const ctx = await context({ ...options, plugins: [report] })
  await ctx.watch()
  console.log('desktop: watching electron/ for changes')

  const stop = () => {
    /* disposing closes esbuild's service process; without it the terminal is
       returned but the child keeps the pipe */
    void ctx.dispose().finally(() => process.exit(0))
  }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
} else {
  try {
    await build({ ...options, plugins: [report] })
  } catch {
    /* esbuild has already printed which entry it could not resolve */
    process.exit(1)
  }
}
