# ADR-0030 — The browser suite drives the real app, with files the engine can open

**Status** Accepted · 2026-12-01 · the `test` job ADR-0016 anticipated

**Context.** `server/*.test.ts` covers authentication and the catalogue over `fastify.inject`:
routes, SQL, scrypt, hashing, ranges. Nothing covered the client, and the browser checks that once
verified the engine died with the prototype (ADR-0015). So the app had no automated answer to
"does it still start, import a book, open it, remember the page?", while the last three PRs
(ADR-0026, 0028, 0029) rewrote the screen that feeds the reader. Verification was a person and a
click.

Two things ruled out the cheap option. A jsdom suite cannot run the engine: `foliate-view` is a
custom element with a **closed** shadow root, it renders the book in an iframe fed from a `blob:`,
PDF goes through a canvas and a `pdf.js` worker, and all of it is loaded as a module script from
`public/` (ADR-0021). Mocks would test the mocks. And the existing fixtures could not be read even
by a real browser: `buildEpub` ships an empty `<spine/>` and `buildPdf` a `/Kids []`, because the
importers never look inside a book. The engine does.

**Decision.**

- **Playwright Test**, Chromium only, one project, one worker. `npm run test:smoke`.
- **Two servers, both real, neither reusable.** `playwright.config.ts` starts the API with
  `npm run start` (the production entry point, not a test double) on its own port with
  `DATABASE_PATH` / `DATA_DIR` under `.tmp/smoke`, and Vite on another port with `API_URL` aimed at
  that API. `reuseExistingServer: false` on both: a busy port fails loudly, where reusing a
  developer's `npm run dev` would silently test the wrong database through the wrong proxy.
- **The seed is part of the server command** — `npm run smoke:seed && npm run start`. The store is
  empty and the owner credential exists before the first request, without depending on whether
  Playwright runs `globalSetup` before or after `webServer`. `e2e/seed.ts` deletes and recreates
  `.tmp/smoke` from a **constant** path, never from an environment variable: a stray `DATA_DIR`
  cannot aim it at `data/`.
- **Four checks, all through the UI.** The gate (anonymous, wrong password, right password);
  import → shelf → reader → page turn → TOC navigation → close → reload → **Continue reading**;
  PDF import → fixed-layout renderer → `1 / 3` → `2 / 3` → page bookmark; `Escape` closes a drawer
  before it closes the reader.
- **Assertions stay outside the reader.** Ready is the toolbar readout leaving `—`, not the spinner
  stopping; "the engine really rendered" is the text of its `blob:` content frame. A cover page is
  still a valid page (ADR-0021) — the check is that a *page exists*, not that it has text.
- **The fixtures grow, they are not replaced.** `buildReadableEpub` (nav document, cover, three
  chapters of prose) and `buildReadablePdf` (real cross-reference table, media boxes, content
  streams) join the metadata builders in `server/test/fixtures.ts`. One file, both suites.
- **CI gains a third job.** `smoke` uses the same `changes` detection as `build`, caches
  `~/.cache/ms-playwright` keyed on `package-lock.json`, installs `chromium --with-deps`, and
  uploads `.tmp/smoke/results` when it fails.
- **Vite ignores `.tmp/`.** The suite writes traces and screenshots while the dev server is
  watching; a page reload mid-test is not a flake worth debugging.

**Consequences.**

- ~20 s on this machine for four specs. The first run on a cold CI runner downloads Chromium
  (~130 MB) unless the cache hits.
- It is a **smoke** suite, not a matrix: one viewport, light theme only, no golden images. Visual
  regressions stay a human review of the sheet; a screenshot baseline is a new decision.
- It asserts the engine as it behaves, not as it ought to. Foliate reports the position fraction at
  the **end** of the visible page, so the first page of a three-chapter book reads `33%` and the
  toolbar's previous arrow is enabled there. The suite asserts that the readout *moves*, so fixing
  the engine will not break the test.
- The specs share one library (`mode: 'serial'`): import, read and remember are one road, and a
  failed spec skips the rest. Each spec still names the state it depends on.
- `npm run typecheck` gains a third config (`tsconfig.e2e.json`); Playwright transpiles without
  checking types, so without it the suite would be the only untyped code in the repository.
- **Vite is started with `--host 127.0.0.1`.** Measured on the first CI run: without it the dev
  server binds `localhost`, which resolves to `::1` first on the runner while the health probe asks
  `127.0.0.1`, and the whole failure surfaced as `Timed out waiting 60000ms from config.webServer`
  with nothing else in the log. The suite names the host it probes on both sides.
- Server-side security is not re-verified here: the `auth` suite already covers it without a
  browser, and this suite signs in like a person.
