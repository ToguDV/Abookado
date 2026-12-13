# ADR-0056 — One tag, three operating systems: the release matrix packages macOS and Windows, unsigned

**Status** Accepted · 2026-12-10

**Context.** The shell shipped for Linux only (gap 9): `electron-builder.yml` carried `deb` and
AppImage targets and one 512 px `icon.png`, and ADR-0054's `release.yml` packaged exactly those
on `ubuntu-latest`. The process was never the obstacle — `CmdOrCtrl` accelerators, every path
from `app.getPath` — so what remained was packaging: the icon formats macOS (`.icns`) and
Windows (`.ico`) require, two more targets, and a CI matrix, because a dmg is built with
hdiutil/`sips` and the NSIS installer stamps its icon with rcedit, neither of which a Linux
runner has. Signing was the open half: electron-builder signs a macOS build whenever it finds
a certificate in the keychain, and asks Apple to notarize a signed one, so a workflow that
merely omitted the settings would fail its macOS leg searching for credentials nobody has —
or worse, succeed on a runner where a stray profile made it half-true.

**Decision.**

1. **A matrix on the tag, then one publish job.** `release.yml`'s packaging job is now a
   three-leg matrix (`ubuntu-latest`, `macos-latest`, `windows-latest`, `fail-fast: false`),
   each leg running the ADR-0054 guard, `desktop:check`, and its own OS's build script —
   `desktop:build` (unchanged), `desktop:build:mac`, `desktop:build:win`, each
   `electron-builder --<os> <target>` behind the same assets+bundle steps, so a local release
   and the workflow's cannot drift. Legs upload only their installers (`.deb`, `.AppImage`,
   `.dmg`, `.exe`); the publish job `needs` all three, merges the artifacts, writes one
   `SHA256SUMS` over every asserted artifact, and creates or clobbers the GitHub Release with
   `gh` exactly as ADR-0054 did. `contents: write` moved down onto that job alone, and the
   version guard gained `shell: bash`, because the Windows runner's default shell is
   PowerShell and would not read it.
2. **Unsigned, stated.** The macOS configuration sets `identity: null` and `notarize: false`
   explicitly, so every CI build is deterministically unsigned and no leg goes hunting a
   keychain or Apple credentials it does not have. Windows configures no signing at all —
   an empty `signtoolOptions` would read as intent — and no certificate secret is invented
   anywhere in the new configuration. The price is known and accepted for a personal app:
   Gatekeeper asks its unsigned-app question on first open, SmartScreen warns about an
   unknown publisher. Signing and notarizing later means a paid Apple Developer ID and a
   Windows code-signing certificate, supplied as CI secrets and one configuration block
   each; that is a deliberate manual step for the owner, not a gap in this one.
3. **The icons are the web icons, redrawn.** `scripts/make-icons.mjs` — already the committed
   generator of `public/icons/*.png` from `src/lib/palette.json` — now also writes
   `electron/assets/icon.png` (byte-identical to `public/icons/icon-512.png`: the same cached
   render), `icon.icns` (eleven PNG entries, 16 px through a true 1024 px `ic10`) and
   `icon.ico` (seven PNG entries, 16–256 px). The mark is rectangles, so every size is drawn
   fresh by the existing supersampling renderer rather than upscaled blurry from the 512:
   the dock icon and the home-screen icon are the same drawing at the sizes each format
   carries, from the one palette source. No new dependency writes the containers; both are
   a header, a directory and PNG payloads.
4. **NSIS is assisted and per-user.** `oneClick: false`, `perMachine: false`,
   `allowToChangeInstallationDirectory: true`, shortcut name `Library`. Per-user is the
   load-bearing choice — no Program Files, no admin prompt, the app installs on a
   locked-down machine — and assisted over one-click because the directory is the one
   installer decision an owner might want. The dmg is the whole macOS ceremony (drag to
   Applications) and carries no zip beside it: a zip exists to feed an auto-updater, and
   this app has none, so the `.blockmap` sidecars of every platform stay in the build leg
   instead of becoming release assets. `electron/packaging.test.ts` holds the contract:
   the three target sections, the explicit unsigned macOS settings, the parseable icon
   containers with their required sizes, and the matrix-plus-publish shape of the workflow.

**Consequences.**

- **A tag now publishes four installers and one sums file** — deb, AppImage, dmg, exe —
  built from the merged commit CI already proved, with `SHA256SUMS` covering every published
  byte (ADR-0054's guard, re-run-replaces-assets rule, concurrency group and absent
  `workflow_dispatch` all survive unchanged). PR CI still never packages.
- **The first macOS and Windows builds happen on the next version tag**, on runners this
  repository does not locally have: the configuration and icons are proven here by parsing
  (the builder loads the config and packages both platforms on Linux until the steps only
  a Mac or Windows host has — `sips`, wine/rcedit — which fail with `ENOENT`), and the
  packaging test holds the textual contract. Installing the `.dmg` and the `.exe` on real
  machines, and their first-open prompts, remain the owner's to witness once.
- **Signing is now the documented manual remainder**, not an accident of omission: a
  Developer ID plus notarization credentials, and a code-signing certificate, each as CI
  secrets with the two configuration lines they unlock. Until then both installers are
  honest about being unsigned, in the config comments and in README's release paragraph.
- **The deb's HomePage is stated in `extraMetadata`** where electron-builder reads it,
  instead of being derived from `.git/config` — a derivation a linked worktree cannot
  satisfy, where `.git` is a file, and which had already made a local `desktop:build`
  fail there. The URL is the repository's own; no other target reads the field.
