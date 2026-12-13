# ADR-0051 — The desktop shell is Electron, and the product decision is ADR-0050's

**Status** Accepted · 2026-12-06

**Context.** ADR-0050 decided what the desktop app *is*: a window over the owner's server, one
origin of state, a first-run screen of its own, a native menu, Linux bundles. It also decided the
runtime — Tauri 2 on WebKitGTK — for the reason that webview is already on the box. The request
that followed was for Electron instead, and the argument for it is not a feature of either: a
shell written in Rust is a second toolchain this repository keeps in step (a `cargo` build, a
`wry` version, a WebKitGTK minor release that renders differently from the Chromium the rest of
the app is tested in), beside a TypeScript codebase that already ships a client, a server and a
test suite. What the app does is not in question; how it runs is.

**Decision.** The shell is Electron 45, packaged by electron-builder 26, and every behaviour
ADR-0050 decided stands untouched.

- **What survives, because it was never about Tauri.** The address is the whole of the shell's
  state: `LIBRARY_URL`, else `desktop.json` — http/https only, no userinfo, no query, no fragment, the origin root, a
  bare host read as `https://`, `host:port` told apart from a scheme by a numeric path and a
  host-shaped name. The probe of `<origin>/api/health` before a window opens, and a server that
  does not answer like a library as a warning the owner may override. The library window as
  **remote content**, the navigation and download policies, the single-instance lock, the menu and
  its accelerators, the two windows' sizes, the title taken from the hostname and defended against
  the page's own `<title>`. The setup screen stays a separate Vite build (`desktop/`,
  `dist-desktop/`) that the deployment's `dist/` never gains. Linux only: `deb` and `AppImage`.
- **What changed is the runtime, and it is written in the language the repository is written in.**
  `electron/` is TypeScript, bundled by esbuild to CommonJS (`dist-electron/main.cjs`,
  `dist-electron/preload.cjs`) the way `server/` is bundled, and `package.json` points `main` at
  it. The rules — the address parser and the config file, the probe, the navigation and download
  policies, the `app://` asset table — take no Electron import, so a display is not needed to
  check any of them.
- **The security frontier is a missing preload, not a capabilities file.** Tauri refused a remote
  origin's IPC because no capability named it; here the library window gets **no preload at all**,
  `nodeIntegration` off, `contextIsolation` on, `sandbox: true`, every permission request *and*
  permission check denied, `<webview>` prevented, and devTools only in an unpackaged run. There is
  nothing on the other end to call: a page talked into invoking a channel finds no
  `libraryDesktop`. Three channels exist — `desktop:state`, `desktop:probe`, `desktop:connect` —
  answered as a `DesktopReply` rather than thrown, so the sentence reaches the screen without
  Electron's "Error invoking remote method" prefix, and the handler refuses any sender that is not
  the setup window's `webContents`.
- **The setup page has a real origin, and its policy arrives as a header.**
  `app://library/index.html` is served by a privileged scheme (standard, secure, fetchable, CORS
  off) out of `dist-desktop/` inside the app, with `Content-Security-Policy` as a response header
  and `X-Content-Type-Options: nosniff` beside it; `assets.ts` refuses `..`, absolute paths and an
  unknown MIME. A `file://` page would have been an origin with no policy at all, and a `<meta>`
  tag is a policy the page it constrains can talk around. This replaces `tauri://` plus the CSP in
  `tauri.conf.json`.
- **What was ported verbatim.** `config.rs`'s address table, `lib.rs`'s probe (`/api/health`, 6 s,
  a redirect reported rather than followed, a 64 KiB body cap) and `window.rs`'s policy table, the
  sentences a refusal prints (they are UI copy), the menu labels and their accelerators, and the
  `(n)` convention for a download name already taken — one case per assertion, now `node:test`:
  41 tests across `config.test.ts`, `probe.test.ts`, `policy.test.ts` and `assets.test.ts`. Those
  assertions were the acceptance criteria for ADR-0050, and keeping them case for case is what
  makes the swap reviewable.

**Alternatives considered.**

- **Keep Tauri.** It works, its window was verified, and a webview the distribution already
  installs is smaller than a bundled Chromium. Rejected by the request: it leaves a second
  toolchain and a second rendering engine to keep in step, which is the cost this change exists to
  remove.
- **Electron with the Node server bundled as a sidecar.** Truly offline, and it still contradicts
  ADR-0050's product decision: two libraries that never converge, ~80 MB of Node and a native
  SQLite build per platform on top of the Chromium already being shipped, and a second server to
  upgrade in lockstep. Changing the runtime is a technical decision; this would have been a new
  product.
- **electron-forge, `electron-store`, `electron-window-state`, a state library.** Each is a
  dependency for a file this app already writes in twenty lines (`desktop.json`, `window.json`) —
  and a schema to migrate in a place where one file is the whole state.

**Consequences.**

- **A Chromium to patch.** The shell now ships its own rendering engine, so a bug in how it loads
  a remote document or hands a chapter to the paginator is a bug this repository carries, not one
  a distribution fixes. The compensation is real: the window and the browser the app is tested in
  are the same engine, so the smoke suite's Chromium is evidence about the shell.
- **~100 MB installers**, where the deb depended on a WebKitGTK the owner's desktop already had.
  That is the price of the decision, it is paid once per machine, and nothing else in the app gets
  larger.
- **An IPC surface exactly three channels wide.** It has to stay that wide: a fourth channel is a
  new capability on the only bridge the shell has, and giving the preload to the library window
  hands the owner's server the first three. The rule is written in `AGENTS.md` so that widening it
  is a decision rather than a patch.
- **The failure path is still the shell's own work.** Electron does report a failed load —
  `loadURL`'s promise rejects and the main process logs `[library] could not load …` — but nothing
  is drawn from it, so a dead address still leaves the engine's error page and the menu as the way
  out (gap 8).
- **The app's profile moved.** `desktop.json`, `window.json` and Chromium's own data live in
  `~/.config/Library`, one directory, because Electron's `userData` is also where a session cookie
  and a worker cache go. An owner of the Tauri build types the address once more: there is no
  migration for one string, and writing one would mean reading another app's directory.
- **What is verified, and how.** `npm run desktop:check` typechecks the shell and runs the four
  tables with no display; `e2e/desktop.ts` seeds a throwaway library, starts the real API,
  launches the bundled app with `LIBRARY_URL`, and asserts that the server saw `GET /` and
  `GET /api/auth/me` and that a window titled after the origin exists (`xwininfo` reads it back).
  CI runs that under `xvfb-run`: a window that opens on a display with no monitor is the closest
  thing to a real one that a runner has.
