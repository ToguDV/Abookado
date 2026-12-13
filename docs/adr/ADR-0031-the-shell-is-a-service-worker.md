# ADR-0031 — The shell is a service worker; a book is offline only when saved

**Status** Superseded by ADR-0064 · 2026-12-02 · implements ADR-0012

**Context.** ADR-0012 decided the shape — installable shell, explicit per-book download, last
write wins — and then nothing was built. The app could only be used with a network: a cold start
offline showed a browser error, a saved position could not be written, and there was no manifest,
no worker and no icon. The four states that have to survive a dead network are different in kind:
the **shell** is one small document plus assets, the **catalogue** is JSON, a **book** is up to
89 MB, and a **position** is a write that must eventually reach SQLite.

**Decision.**

- **A hand-written worker**, `public/sw.js`, no Workbox, no build step. It precaches the shell
  document, the manifest, the icons and the reading engine (`/vendor/foliate-js/*.js`, ~250 KB),
  because a book saved today must open on the first offline visit, not only after a book was read
  online once. `vendor/pdfjs/` (5.3 MB) is **not** precached: it caches itself the first time a PDF
  is opened, and a reader who never opens one should not download it.
- **Three fetch rules and no more.** Navigations: network first, the cached document when the
  network is gone (every navigation is stored under `/`; the query string is the app's business).
  Same-origin assets: cache first, refreshed behind (the build's hashes make them immutable).
  `/api/*`: **never cached**, except `GET /api/books/:id/cover`, which never changes under one id.
  A cached `401`, catalogue or progress answer would be a lie the app cannot see through.
- **Book bytes live in IndexedDB**, not in the worker's cache: `app/lib/offlineStore.ts` keeps one
  record per saved book (`bytes` + the detail it was saved with). A 89 MB PDF in `localStorage` is
  impossible, and in the Cache API it could not be evicted one book at a time or listed for the
  UI. Saving is an explicit act from the book drawer, shows the download fraction, and is offered
  only while the network is up.
- **Snapshots live in `localStorage`**: the last catalogue the server answered with, the owner's
  name, and the last position per book. Small JSON, read synchronously on boot. They are what make
  a cold offline start render the shelf instead of the sign-in form; the cookie is still the only
  session, and the first `401` clears the name and signs out.
- **Writes made offline are queued, one per book, newest capture wins**, and flushed on mount, on
  `online` and after sign-in. The server already refuses a capture older than the stored one
  (ADR-0023), so a flush can never move a position backwards; nothing here has to merge.
- **The page hands the worker what it already fetched.** The visit that *installs* the worker
  loaded its scripts before the worker existed, so on `controllerchange` (and on `load` when one is
  already in control) the page posts `performance.getEntriesByType('resource')` and the worker
  fetches them into the shell cache. Without this the first offline boot has the document and none
  of the scripts.
- **The reader loses nothing without a network.** `openBookFile` prefers the network and falls back
  to the saved bytes; the detail comes from the saved copy; the position comes from the device's
  own record instead of the `GET` that failed; a book nobody saved answers "not saved on this
  device" rather than spinning.
- **The worker is registered in production and in the smoke suite only**
  (`import.meta.env.PROD || VITE_ENABLE_SW === '1'`). In `npm run dev` a cache-first worker over
  Vite's module graph would serve yesterday's source.
- **The icons are generated**, `scripts/make-icons.mjs` → `public/icons/*.png`: the same three
  spines and plank as `Wordmark`, in `palette.json` colours, encoded by hand (no dependency, no
  external image). `npm run icons` rewrites them.

**Consequences.**

- **Measured, and it cost an afternoon:** Vite's dev responses carry `Vary`, so `cache.match(req)`
  missed entries `cache.put` had written — the worker answered `net::ERR_FAILED` for modules it
  was holding. Every lookup passes `{ ignoreVary: true }`; the cache key is the URL.
- A first offline boot requires one controlled page load. That is what the warm handover fixes;
  it is verified in `e2e/app.spec.ts` by asserting the engine is cached and then reading a book
  with `context.setOffline(true)`.
- **PDF offline is a second-class citizen**: it works once the pdf.js bundle has been fetched in
  that browser (any PDF opened online). Precaching 5.3 MB on install to cover a case that resolves
  itself was not worth it — recorded in `ARCHITECTURE.md` as a gap, not a bug.
- **Annotations do not queue.** A highlight or note created offline fails with its toast; the
  queue covers positions only, because an annotation needs a server id the client cannot invent.
  **Amended by ADR-0037.** The id is minted by the client, so annotations queue too, in
  `library-pending-annotations`, and the drawer marks the card until the flush lands.
- Covers accumulate in `library-covers` and are not pruned when a book is deleted; they are a few
  KB each and bounded by the number of books ever opened.
- The shell cache is versioned by a literal in `sw.js` (`VERSION`). Forgetting to bump it on a
  change that alters the shell means a stale document served network-first with stale assets
  behind it — the bump is part of shipping the worker.
- The worker is a **browser** decision, so it needs HTTPS (or `localhost`): behind the reverse
  proxy of `AGENTS.md`, installability and offline both depend on TLS being in place.
- The app is now 20 CSS/JS KB larger on first load and 250 KB of engine prefetch at install; on a
  2 GB VPS that is client-side weight only, and the API learned nothing new.
