#!/usr/bin/env node
/*
 * `npm run desktop:smoke` / `desktop:covers` — the shell suites, headless.
 *
 * These two suites launch the real Electron app, which opens a real window.
 * Run directly they put that window on the developer's own display: it steals
 * focus from whatever is open, and a developer clicking through their own
 * desktop can just as easily close the suite's window mid-run. A test that
 * interrupts the person running it gets closed, not read — so by default the
 * suites run under `xvfb-run` on Linux, on a virtual display nobody can see,
 * exactly as CI runs them. The suites' own "no display, skip" path stays for
 * machines with neither a display nor xvfb.
 *
 * `LIBRARY_SMOKE_HEADED=1` is the deliberate opt-out: the window goes to the
 * real display, for watching a failure happen. Nobody's loop should need it
 * unset.
 *
 * Usage: node scripts/desktop-smoke.mjs <suite.ts>
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const target = process.argv[2]
if (!target) {
  console.error('usage: node scripts/desktop-smoke.mjs <suite.ts>')
  process.exit(2)
}

const tsx = join(process.cwd(), 'node_modules', '.bin', 'tsx')
if (!existsSync(tsx)) {
  console.error('[desktop-smoke] tsx not found — run npm install first')
  process.exit(2)
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' })
  if (result.error) {
    console.error(`[desktop-smoke] could not start ${command}: ${result.error.message}`)
    process.exit(2)
  }
  process.exit(result.status ?? 1)
}

/* Deliberate headed run: the developer asked to watch the window. */
if (process.env.LIBRARY_SMOKE_HEADED === '1') {
  run(tsx, [target])
}

/* Linux with xvfb: a virtual display, no window on the developer's screen. */
if (process.platform === 'linux') {
  const probe = spawnSync('xvfb-run', ['-V'], { stdio: 'ignore' })
  if (!probe.error && probe.status === 0) {
    run('xvfb-run', ['-a', tsx, target])
  }
}

/* macOS, Windows, or no xvfb: Electron needs a display there, and the suites
   skip honestly without one instead of pretending a window opened. */
run(tsx, [target])
