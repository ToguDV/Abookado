# ADR-0035 — The sheet is smoke-tested from its own registry

**Status** Accepted · 2026-12-05 · covers the second entry point ADR-0030 left out

**Context.** ADR-0030 built the browser suite for the application at `/` and said so in its
consequences: "the sheet at `/components` is not covered at all". The sheet is where every visual
decision in this repository actually lives — ~48 specimens, both themes, eight sections — and the
only thing that ever checked it was a person scrolling it. The failure it invites is quiet: a
specimen that throws takes the whole render tree down, and a specimen that returns `null` leaves an
empty stage that looks like a spacing bug. `npm run build` cannot see either, since the types are
fine and the bundle still builds.

**Decision.**

- **The registry moves out of `App.tsx`.** `src/catalog/sections.ts` holds `sections` as plain data
  (no JSX, no imports), and `App.tsx` imports it. The index, the render tree and the browser test
  read one list, so "registered" has one meaning and cannot drift into two. Importing `App.tsx` from
  a spec would have dragged React and every component into Node for a list of ids.
- **`e2e/sheet.spec.ts` asserts the structure in both directions.** Every section in the registry
  exists once, carries its title as an `h2`, and its header count equals `items.length`. Every
  `[id, Name]` is an element with that id, inside that section, with the name as its `h3` — and its
  stage holds something: an element, or text, with a box. Then the specimen-shaped sections found
  in the DOM (`section > div > header > h3`, the shape `Specimen` alone produces) must equal the
  registry, so a rendered-but-unregistered specimen fails too. The index nav's anchors are compared
  to the registry in order (`#section` then its items), which is the same claim from the reader's
  side.
- **One overlay is walked with the keyboard.** The `Dialog` specimen: the trap lands on the first
  control, the page behind it does not scroll, `Shift+Tab` off the first wraps to the last and `Tab`
  off the last comes back, six `Tab`s never leave the panel, `Esc` closes it, the lock is released
  and focus returns to the button that opened it. Every overlay in `src/` uses the same
  `useFocusTrap`, so one walk covers the contract.
- **Dark is checked as variables, not as a class.** Toggling the header's `ThemeToggle` must set
  `class="dark"` / `data-theme="dark"` / `aria-pressed`, **and** change `--canvas` plus the computed
  `background-color` of `body` and of a specimen's card. Toggling back must restore both. A class
  that flips while the variables do not is exactly the bug a screenshot of one theme cannot catch.
- **No golden images, still.** ADR-0030 deferred pixel baselines "after the suite is stable, not
  before"; nothing here changes that. A diff that is green while a token drifts is worse than no
  diff, because it teaches the suite to be ignored.

**Consequences.**

- CI needs no change: `smoke` runs `npm run test:smoke`, which picks up the new file. It costs about
  nine seconds and needs no session — `/components` is public, so it runs before or after the app
  spec and shares no state with it.
- `src/catalog/sections.ts` is now the single place a component is registered. The five-step
  checklist in `AGENTS.md` and `CONVENTIONS.md` points there instead of at `App.tsx`.
- The test leans on `Specimen`'s markup: a section wrapping a header with the name and a stage div.
  Changing that markup means changing the spec in the same branch — recorded here so the coupling
  is a fact, not a surprise.
- A new specimen needs no test edit. A new section needs none either. Only the registry changes,
  which is the point of reading it.
- What stays uncovered: one viewport (1280×800), no screenshot comparison, and nothing about the
  app's screens beyond what `app.spec.ts` already drives.
