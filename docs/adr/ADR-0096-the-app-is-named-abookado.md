# ADR-0096 — The app is named Abookado, in every installer and window

**Status** Accepted · 2026-12-14

**Context.** The README and the repository called the product Abookado, but everything the owner
actually installed and opened still said `Library`: `electron-builder.yml` packaged
`productName: Library` with `appId: dev.library.desktop`, `executableName`/`desktopName`/
`packageName` `library-desktop`, the NSIS shortcut `Library`, the release title
`Library <tag>`, the artifact upload `library-<os>`, the npm package `library-ui`, the app menu
`Library` / `Quit Library`, both window titles (`Library — Connect`, `Library — <host>`), the
user agent `LibraryDesktop`, the page titles, the desktop footer and the Wordmark. A release
named after a word the product does not use is a release nobody can match to the app they
opened.

**Decision.** One name, everywhere a person can see or install it:

- `electron-builder.yml`: `appId: dev.abookado.desktop`, `productName: Abookado`,
  `desktopName`/`executableName`/`packageName` `abookado-desktop`, NSIS `shortcutName: Abookado`.
  The `artifactName` templates stay `${productName}-${version}-${arch}.${ext}`, so installers
  ship as `Abookado-<version>-<arch>.<ext>`.
- `package.json`'s `name` becomes `abookado`, the fallback Electron reads for WM_CLASS.
- `.github/workflows/release.yml` uploads artifacts as `abookado-<os>` and titles the release
  `Abookado <tag>`.
- The shell says Abookado in `APP_NAME` (so `userData` moves to `…/Abookado`), the menu, the two
  window titles, the `AbookadoDesktop/<version>` user agent, the connect screen's footer and its
  HTML title. `electron/main.ts` renames an existing `…/Library` profile into the new directory
  once before creating it, so a saved address and session cookie survive the rename; a failed
  rename leaves a fresh profile instead of refusing to start.
- The Wordmark, the sheet's `<h1>`, `index.html`'s title and `components/index.html`'s title say
  Abookado too — the brand the owner sees is the same name the installer carries.

What keeps the word "library" is the noun, not the brand: the owner's collection, route comments
and copy that speak of "a library" or "the library window", and the `LibraryScreen`/
`useLibrary`/`library-theme` internal identifiers. Historical ADRs quote the old names as they
were; they are not rewritten.

**Consequences.**

- **A new install is `Abookado-<version>-<arch>.deb` / `.AppImage` / `.dmg` / `.exe`**, the deb's
  `Package` is `abookado-desktop`, the desktop entry is `abookado-desktop.desktop`, and the
  Windows Start-menu and desktop shortcuts are `Abookado`. An owner upgrading from a `library-desktop`
  package removes that one first; the profile directory is carried over by the boot migration.
- **The Linux and Windows profile paths change** (`~/.config/Abookado`, `%APPDATA%\Abookado`) and
  the macOS bundle id becomes `dev.abookado.desktop`; a machine that already ran the old build is
  migrated by the rename in `main.ts`, which only fires when the new directory does not exist yet.
- **`electron/packaging.test.ts` pins the new names** (appId, productName, `abookado-desktop`
  executable/package/desktop name, `Abookado` shortcut) and `e2e/desktop.ts` plus
  `e2e/sheet.spec.ts` read the new window titles and heading, so a stray `Library` in the release
  path fails a gate rather than shipping.
