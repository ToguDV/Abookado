# ADR-0050 — The desktop app is a window over the server, not a second copy

**Status** Accepted · 2026-12-06

The runtime underneath this decision is Electron (ADR-0051); everything it says about the product
still holds.

**Context.** The library is already installable: a manifest, a worker that precaches the shell and
the engine, and per-book offline copies in IndexedDB (ADR-0031, ADR-0036, ADR-0043). What a
browser cannot give the owner is an *app* — a window that is the library, its own icon in the menu,
a native menu bar for the things a webview has no UI for, and no tab strip or address bar to fall
out of. The request was Tauri; the question behind it is what the binary should **be**, because
every answer that keeps books locally forks the data model. The capture-time merge for positions
(ADR-0023), the client-minted annotation id (ADR-0037), the tombstone that refuses a replayed
delete (ADR-0040), the content-addressed store and the import pipeline all assume one library on
one server, and a second copy that never syncs is not a feature but a fork.

**Decision.** `src-tauri/` is a Tauri 2 shell, and the library window is the owner's own origin.

- **One origin is the whole of the app's state.** `LIBRARY_URL`, else `desktop.json` in the
  platform config directory: `{"version":1,"server":"https://…"}`. It is validated in Rust before
  a window exists — http or https only, no userinfo, no query, no fragment, and **the origin
  root**, because the client asks for absolute `/api/…` paths and the worker claims `/`; a library
  under a sub-path would load and then fail every request. A bare host is read as `https://`, and
  `host:port` is told apart from a scheme by a numeric path and a host-shaped name
  (`localhost:8787` is not the scheme `localhost`; `mailto:1234` is not a host). The save is
  written beside the file, synced and renamed, so neither a crash nor a power cut can cost the
  owner the only thing the app remembers.
- **The setup window is the shell's own screen.** `desktop/` is a small React screen built by
  `vite.desktop.config.ts` into `dist-desktop/`, embedded in the binary, drawn from the components
  and tokens the rest of the app uses (`Wordmark`, `Button`, `TextField`, `Alert`, `Collapsible`) —
  which is why `check:tokens` scans `desktop/` and `tailwind.config.js` includes it. It asks Rust
  to probe `<origin>/api/health`: no CORS, and no cookie juggling, because the probe is not the
  session. A server that does not answer like a library is a **warning the owner can override**,
  not a wall: a saved book should still open while the server is down.
- **The library window is remote content, and Tauri knows it.** Tauri 2 refuses the IPC of a remote
  origin unless a capability names it, and `capabilities/default.json` names only the setup window.
  The page loaded from the server therefore has no command, no filesystem and no shell. That
  frontier is the reason for this shape, not a detail of it.
- **Two policies keep it a window and not a tab.** A navigation inside the origin replaces the
  document; any other http(s) or `mailto:` address is handed to the system browser, once per three
  seconds, and the reader stays where it is — `decide` also runs for subframe loads, and a page with
  three cross-origin iframes would otherwise open three browsers. `blob:` and `data:` pass because
  that is how the engine is handed a chapter (ADR-0021); `about:` is ours; every other scheme is
  refused. The address is read from state at decision time, never captured when the window is built:
  the window is reused when the owner changes server, and a frozen copy would veto the navigation
  that change exists to perform. A new window is denied and opened externally. A download is
  accepted into the platform's download directory under **the last path component** of the name the
  server's `Content-Disposition` suggested — that name is the server's choice of a path on this
  machine, and `..` in it would otherwise walk out of the download directory — with wry's `(n)`
  convention for a name already taken.
- **The menu is the part a webview cannot do.** Reload, reload from the server, zoom in / out /
  actual size (the webview's own zoom, not the reader's type size), toggle full screen, change
  server, open in browser, quit. The zoom is kept in the shell and re-applied whenever a window is
  created or navigated, or the menu's number would stop being true. Window size and place persist
  (`tauri-plugin-window-state`); the zoom does not, because it is the one preference the shell keeps
  in memory. A second launch focuses the window the first one has, instead of opening another reader
  against the same session.
- **Linux only.** `deb` and `appimage`, icons drawn from the same palette source as the PWA
  (`public/icons`, `npx tauri icon`). No macOS or Windows targets in this repository yet.

**Alternatives considered.**

- **Electron.** The default answer, and the one that costs most: a second Chromium to patch, ~100 MB
  of runtime, and an IPC surface with a decade of foot-guns. The webview this app needs is already
  on the box.
- **Bundle the Node server as a sidecar and keep the library locally.** Truly offline, and it
  contradicts the product: two libraries, one on the VPS and one on the desktop, that never
  converge — everything ADR-0040 exists to make true stops being true. It also ships ~80 MB of
  Node plus a native SQLite build per platform, and a second server to upgrade in lockstep.
- **Serve `dist/` from `tauri://` and call the API cross-origin.** It looks tidier and is worse:
  the session cookie becomes cross-site (`SameSite=None; Secure`, so http on a LAN box stops
  working), the server grows a CORS policy and an absolute API base, and the client grows a
  build-time setting the deployment does not have. The server does not have to change at all if
  the origin *is* the app.
- **A wrapper with no policy: a `url` in the config, nothing else.** That is a browser tab with
  fewer controls: a link to a publisher's site strands the session in a chrome-less window, a
  download does nothing visible, and there is no way back to the shelf.
- **Drive it with `tauri-driver` in CI.** Needs `WebKitWebDriver` on the runner and a display; the
  suite would prove less than `e2e/desktop.ts` does for a fraction of the setup — see below.

**Consequences.**

- What is verified, and how: `e2e/desktop.ts` seeds a throwaway library, starts the real API,
  launches the built binary with `LIBRARY_URL`, and asserts that the server saw `GET /` and
  `GET /api/auth/me` (only the app's JavaScript asks for the second) and that a window titled after
  the origin exists. The first-run flow was walked on a real display: the address typed into the
  setup window writes `desktop.json`, probes `/api/health`, closes itself and opens the library
  window, which then signs in against the server and draws the shelf. `cargo test` covers the
  address rules and the config file without a display.
- The app's profile is its own (`~/.local/share/dev.library.desktop`): session cookie, worker cache
  and WebKit data live there, not in the browser's. Signing in twice is correct — two clients of
  one library. For the same reason the setup screen and the shelf do not share a theme: they are two
  origins, so `localStorage` is two stores, and the first-run screen follows the system until the
  library itself is opened. It also loads no webfont — there is no server to ask yet — so it renders
  the app's frame in the fallback stack, which is why it borrows `LoginScreen`'s frame rather than
  inventing one.
- A wrong address is recoverable (menu → *Change server…*, `Ctrl+Shift+S`). A **dead** server is
  not: wry reports no failed load, so WebKitGTK paints its own error page and the menu is the way
  out (gap 8).
- HTTPS is the owner's, as everywhere else (ADR-0049): both the probe and the webview refuse an
  untrusted certificate. The fix is a real certificate, not a flag.
- The shell's screen is a second bundle to keep in step: `npm run desktop:assets` builds it, and
  `npm run build` deliberately does not, because the deployment's `dist/` must not grow a page no
  server serves.
- No sandbox beyond the webview's own: the app defines three commands (read the state, probe,
  connect) and exposes none of them to the page it displays. `open` (the system browser) is called
  from Rust on a policy decision, never invoked from the DOM.
