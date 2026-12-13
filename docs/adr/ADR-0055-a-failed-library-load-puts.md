# ADR-0055 — A failed library load puts the connect window back, classified

**Status** Accepted · 2026-12-10

**Context.** A first run against a dead address — or a saved one whose server is down before
the worker has ever cached the origin — left Chromium's own error page as the face of the app:
`loadURL` rejected, the main process logged `[library] could not load …`, and the only way out
was the menu (*Change server…*, *Reload from server*). Electron already reports the failure
properly (`did-fail-load`, with Chromium's net error code); nothing was drawn from it, and the
code separates causes that want different sentences — a refused connection is checked at the
server, a refused certificate is checked at the address and its trust.

**Decision.**

1. **Classify purely, in `policy.ts`.** `classifyLoadFailure(errorCode, url)` maps the code to a
   kind — `unreachable` for the no-answer family (refused, reset, timed out, name not resolved,
   address unreachable), `certificate` for Chromium's -200…-299 certificate range, `failed` for
   everything else — and returns the kind, the code, the failing origin, and the sentence that
   kind carries. The table is unit-tested by code; whether a failure is the main frame's and of
   the origin in force is the caller's check, so the classifier stays a function of two values.
2. **The setup window is the failure surface.** `did-fail-load` is watched on the library window
   alone, main frame only, aborted loads (-3) aside, and only for the origin in force: it logs,
   stashes the classified failure, reopens the setup window (reloading it if it already existed,
   since a shown-but-stale page cannot learn of the failure), and **closes the library window**
   rather than keeping Chromium's page behind the setup one. The setup window is reopened before
   the close, so no moment has zero windows on Linux. The setup window's own `app://` loads get
   no handler and cannot recurse; a reload the worker answers offline is a successful load
   (ADR-0031) and never reaches this path.
3. **The failure rides `desktop:state`, once.** `DesktopState.loadFailure` is backed by a pending
   failure in main-process memory that `readState` takes and clears — one-shot, because it is an
   event, not a setting: the screen copies it into its own state, and re-serving it on every read
   would resurrect a stale danger over a corrected address. The screen renders it as a danger
   alert above the form — title, sentence, failing address — prefills the field with that address
   ahead of the saved server, and offers *Connect anyway* through the existing connect path.

**Consequences.**

- **No privilege changes hands.** The library window still has no preload, no permission is
  granted, navigation policy is untouched (ADR-0050, ADR-0051); the three channels are still
  answered for the setup window's `webContents` only, and the sender check runs before the
  one-shot failure can be consumed. The pending failure is never persisted — `desktop.json`
  still holds exactly one address, because a second setting would be a decision, and this is
  not one.
- **The way back shortens.** From a dead first run, the owner's next act is on the screen in
  front of them — correct the address, or *Connect anyway* once the server is up — rather than
  a menu item whose label only makes sense once you know there is a menu.
- **`e2e/desktop.ts` drives a closed port** against the bundled app and reads the setup page
  itself over a loopback debugging port opened for that launch alone (window titles cannot read
  page text): the alert, the address in it, the prefilled field, and the library title gone.
