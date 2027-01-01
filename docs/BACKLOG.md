# Backlog

The work that is left, in the order I would do it. `ARCHITECTURE.md` § *Known gaps* says **what** is
missing and why; this file only decides **when**, so an entry cites a gap by number instead of
restating it. `docs/adr/` holds the reasons behind what already shipped (the index is
`DECISIONS.md`) — nothing below is decided yet, and an item that changes a decision carries its ADR
in the same branch.

How to use it: one item, one branch, one PR (`AGENTS.md`). Take the top item unless something
breaks; the order is a judgement about return, not a promise to finish in sequence. An item is done
when its **Done when** line is green, not when the code is written. Finished items are deleted, not
ticked — git keeps the history, and a backlog that grows a graveyard stops being read.

| # | Item | Size | The one-line reason | Done when |
| --- | --- | --- | --- | --- |
| 5 | Resume a paginated EPUB at the exact position (gap 5) | medium | A range CFI restores at the range's start, a page before where reading stopped. | Reopening lands at the saved fraction within the same page the readout showed, and the two-session e2e asserts the exact resume, not only end-of-exchange convergence. |

Gap numbers cite `ARCHITECTURE.md` § *Known gaps*.

Sizes are rough: **small** is one sitting and one PR, **medium** is a branch with tests and a
specimen or two, **large** is an ADR before a line of code.

---

## Manual — needs the owner's hand

What remains is not code an agent can write or verify from a Linux box. It is recorded here so
none of it is mistaken for done:

- **Cut releases by tag.** Done for v0.2.0 through v0.11.1: version bumped by PR (#65, #69, #72,
  #75, #80, #84, #100, #104, #106, #109, #111, #114, #119, #127), tag pushed from the merged
  commit, and the three-OS matrix published the deb, AppImage, dmg and exe with one `SHA256SUMS`
  (ADR-0056).
  v0.2.0's first run failed every leg — the builder tried to publish itself and Vite could not
  resolve a Windows path (#66) — and because nothing had published yet the tag was moved
  to the fixed commit and re-pushed; v0.3.0, v0.3.1 and v0.3.2 published clean on the first run.
  v0.4.0 was the first tag to run the `android` leg and that run failed; the tag moved to the CI
  fix (#81) and passed. That leg was retired with the client (ADR-0095), so v0.10.0 is the first
  tag that ships the three desktop installers and nothing else. v0.11.0's first run failed the
  Windows leg in the shell tests — one download-name assertion was written in POSIX separators
  (#124) — and the tag moved to the fix and passed; `ci.yml` runs those tests on Linux only, which
  is why only the tag could see it. The next release repeats the same two steps.
- **Sign the macOS build.** A paid Apple Developer ID, a Developer ID Application certificate
  and notarization credentials as CI secrets, then the `mac.identity`/`notarize` lines in
  `electron-builder.yml` they unlock (ADR-0056). Until then the dmg is unsigned and Gatekeeper
  asks its unsigned-app question on first open.
- **Sign the Windows installer.** A code-signing certificate as a CI secret plus the
  `signtoolOptions` block it unlocks. Until then SmartScreen warns about an unknown publisher.
- **Witness the first installs.** Install the `.dmg` on a real Mac (drag to Applications,
  first-open Gatekeeper) and the `.exe` on a real Windows machine (per-user install, shortcuts)
  once. CI builds both; nobody has run either on its own OS yet.
- **Check the touch paths on a real WebKit device.** On iPhone/iPad Safari: long-press to
  select, lift the finger (the ordering defect was measured in a harness, and the fix is
  verified in headless Chromium only), drag a handle and tap a colour while it settles, open
  the palette and press Escape with it unfocused. While there, open a two-page-spread
  pre-paginated EPUB at a zoom ≠ 100% and select text — that fix is verified on a
  single-page fixture in Chromium, and both derivations are per-frame but unmeasured on
  WebKit layout. `offsetWidth` under a CSS transform in a shadow iframe is the one assumption
  only a device can confirm. The magnifier a phone shows while a selection handle is dragged
  is native OS chrome — no page code draws it and no CSS removes it while the native handles
  stay (ADR-0059); it stays unless custom-drawn handles are ever decided on.
- **Eyeball the failure alert once.** In the packaged app, light and dark: point the shell at
  a dead address and read the connect window's danger alert (title, address, *Connect anyway*,
  prefilled field). It is verified through the DOM and by CI's xvfb smoke (ADR-0055), never by
  a human eye yet.

---

## Not on the list, on purpose

- **Extracted covers for AZW3.** Generating the jacket client-side is the decision, not the
  compromise (ADR-0019, narrowed by ADR-0026). A PDF's cover is its first page and is painted in the
  client now (ADR-0045); an AZW3's is an image index inside an EXTH record, which is a MOBI reader's
  job rather than a renderer's, and the owner can put their own image on the book in one action
  (ADR-0044).
- **Real parsing in the sheet.** Upload progress and `BookPage` are simulated on purpose (ADR-0015).
  The sheet is the visual contract; wiring a parser into `src/` is a review reject.
- **Re-vendoring `foliate-js`.** A procedure, not a feature: `public/vendor/foliate-js/VENDORED.md`
  owns it, including the `pdf.js` patches. There is no precache list to regenerate: the worker
  was retired (ADR-0064).
- **Golden images for the sheet.** The new spec asserts structure, the keyboard and the theme
  swap; a pixel baseline is still a separate decision (ADR-0035).
- **A router, a state library, a CSS-in-JS runtime.** Out of scope by `AGENTS.md`, and nothing above
  needs one.
