# ADR-0064 — The browser is the desktop renderer's surface; the PWA is retired

**Status** Accepted · 2026-12-11 · supersedes ADR-0031 and ADR-0036

**Context.** ADR-0031 made the web client a PWA: a hand-written worker precaching the shell and
the foliate engine, a manifest and icons, per-book bytes in IndexedDB, snapshots and write
queues in `localStorage` (ADR-0036 warming pdf.js on save). Since then the desktop shell has
shipped (ADR-0050): its library window loads the client the server serves, sandboxed, with no
preload and no IPC. In that window the installed PWA was never the product — the window is —
and the worker was a second copy of the app to keep in sync: two precache lists in
`public/sw.js` that had to be hand-updated at every re-vendor, a shell-cache `VERSION` bump
consequential enough that ADR-0060, ADR-0061 and ADR-0062 each recorded one, and a stale-while-
revalidate shell that could serve yesterday's engine on a phone (ADR-0061's PWA-vs-tab note).
Meanwhile offline reading got a real home: the Android client (ADR-0065) stores books as files
and everything else as SQLite rows, with no cache-list to maintain.

**Decision.**

- **Retire the PWA.** `public/sw.js`, `public/manifest.webmanifest` and `public/icons/` are
  deleted; `index.html` links no manifest or icon; nothing registers a worker.
- **The web client is online-only.** `app/lib/offline.tsx` and `app/lib/offlineStore.ts` are
  deleted with it: no IndexedDB books, no `localStorage` snapshots or write queues, no
  *Not synced* cards, no Offline shelf filter. A create goes straight to the API.
- **The web client's job is restated:** it is the renderer the Electron library window loads
  from the owner's server (ADR-0050), and the same build is what a browser gets. `/components`
  (the sheet) is unchanged.
- **Offline reading is Android's** (ADR-0065): per-book files plus a SQLite store and queues
  in `mobile/lib/offline/`, under the same capture-time and tombstone rules (ADR-0023,
  ADR-0040) the worker queues obeyed.

**Consequences.**

- A dead network in the browser or the desktop window is a failed load — classified by the
  shell into its connect window (ADR-0055) — never a cached shell answering from precache.
  There is no first-offline-boot problem, no `VERSION` bump ritual, and no precache list for
  re-vendoring to regenerate (`VENDORED.md` records the change: no list to maintain).
- ADR-0031 and ADR-0036 are superseded whole; their content stands as the record of the
  design that shipped. ADR-0043's annotated-set-in-IndexedDB is likewise gone with the store
  that held it; the Android store keeps the same idea as SQLite rows.
- Anyone with the old PWA installed keeps a worker that serves the last precache until the
  browser discards it; the server no longer sends `sw.js`, so no new install is possible.
  This is a single-owner deployment: no migration path is owed.
- The smoke suite no longer boots offline; it proves two-device convergence by position
  instead (gap 8 in `ARCHITECTURE.md` records what that proof does not cover).
