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
| 5 | Make PDFs annotable on Android (gap 5) | large | The phone reads PDFs read-only; highlights and notes are desktop-only there, and its PDF navigator paints no decoration. | A selection in a PDF on Android creates a highlight that paints after reload, syncs to the server, and shows in the annotations list; the read-only notice is gone because it is no longer true, and a desktop PDF highlight paints there too. |
| 7 | Read AZW3 on Android (gap 7) | medium | AZW3 answers *can only be read on the desktop app* in the Android reader route. | An AZW3 book opens in the Android reader, turns pages and saves progress; the desktop-only message is removed because the route no longer needs it. |
| 8 | Resume a paginated EPUB at the exact position (gap 8) | medium | A range CFI restores at the range's start, a page before where reading stopped. | Reopening lands at the saved fraction within the same page the readout showed, and the two-device e2e asserts the exact resume, not only end-of-exchange convergence. |
| 9 | Pin the page while a selection handle is dragged (gap 9) | large | The Android WebView scrolls its own viewport mid-drag, and a paginated resource blanks for a frame until it snaps back; the app's half is fixed (ADR-0091), the engine's is not. | On a physical device, dragging either handle through a long selection never blanks the page, in the book that reproduces it today. |

Gap numbers cite `ARCHITECTURE.md` § *Known gaps*. Items 5 and 7 each change a decision in
ADR-0066, so each carries its ADR in the same branch (`AGENTS.md`). Item 6 shipped as ADR-0072 and
ADR-0076 on the web, ADR-0083 for placement and the jump, and ADR-0090 for the phone's paint.

Sizes are rough: **small** is one sitting and one PR, **medium** is a branch with tests and a
specimen or two, **large** is an ADR before a line of code.

---

## Manual — needs the owner's hand

What remains is not code an agent can write or verify from a Linux box. It is recorded here so
none of it is mistaken for done:

- **Cut releases by tag.** Done for v0.2.0, v0.3.0, v0.3.1 and v0.3.2: version bumped by PR
  (#65, #69, #72, #75), tag pushed from the merged commit, and the three-OS matrix
  published the deb, AppImage, dmg and exe with one `SHA256SUMS` (ADR-0056). v0.2.0's
  first run failed every leg — the builder tried to publish itself and Vite could not
  resolve a Windows path (#66) — and because nothing had published yet the tag was moved
  to the fixed commit and re-pushed; v0.3.0, v0.3.1 and v0.3.2 published clean on the
  first run. The next release repeats the same two steps.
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
- **Back up the Android keystore.** The keystore at `~/.config/abookado` (alias `abookado`)
  and its passwords, in a second place outside this machine and outside the repo. If they are
  lost, no APK can ever update an installed one (ADR-0067). Done when a restore from the backup
  alone can sign a build — tested, not eyeballed.
- **Cut the first tag with the `android` job.** v0.3.2's APK/AAB were built and signed locally;
  the next `vX.Y.*` tag is the first run of `release.yml`'s android leg in CI. Watch it publish
  the `.apk` and `.aab` into the release and into `SHA256SUMS` (ADR-0067).
- **Run the APK on a real phone.** Install the signed APK on a physical Android device and walk
  setup → login → EPUB → highlight synced → PDF → dark mode, then the paths only a real device
  proves: long-press selection and the colour menu, dragging a highlight's handles, an offline
  save + airplane-mode read + reconnect sync, and a PDF turning pages read-only. Read a book on
  the phone after reading it on the desktop and confirm the desktop's position is not replaced;
  make a note on the phone and see it listed — and painted at the passage — on the desktop
  reader. There is no emulator pass to prepend locally — emulators are banned on this PC and
  allowed only on GitHub's runners (ADR-0068); here a device is both the checklist and the
  verdict.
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
