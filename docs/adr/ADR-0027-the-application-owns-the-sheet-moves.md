# ADR-0027 — The application owns `/`, the sheet moves to `/components`

**Status** Accepted · 2026-11-29

**Context.** ADR-0017 gave each client root its own `index.html` and left the sheet at `/` because
it was the only thing that existed; the application answered `/app/`. The application has since
become the product — sign-in, import, the library, the reader — while the sheet is the visual
contract a developer consults. Sending a reader to `/app/` and a newcomer to a component catalogue
inverts that: the root URL of a personal library showed specimens, not books.

**Decision.**

- **`index.html` is the application.** It moved to the project root, so `/` is the library; its
  entry script stays `app/main.tsx`. `app/index.html` is gone.
- **`components/index.html` is the sheet**, served at `/components`. The script stays
  `src/main.tsx`; nothing in `src/` or `app/` had to move, because the two entries were always
  separate bundles over the same `src/index.css`.
- **Both entries stay separate Vite inputs.** `build.rollupOptions.input` maps them to
  `dist/index.html` and `dist/components/index.html`; the app is not merged into the sheet and the
  sheet is not shipped to readers who never open it.
- **`/components` without a trailing slash is rewritten, not redirected.** A dev/preview
  middleware maps it to `/components/` before Vite's history fallback, which would otherwise answer
  with the application's `index.html` and silently render the library at the sheet's address. No
  router is added: two entries, two URLs, as before.
- **The token guard scans the new location.** `scripts/check-tokens.mjs` lists
  `components/index.html`, and CI's changed-file regex counts `components/` as code, so the sheet's
  entry cannot drift out of the guard by moving.

**Consequences.**

- `/` is the product and `/components` is the reference. Bookmarks to `/app/` break; this is a
  single-user app with no external links, so no redirect is kept.
- A static host in front of the bundle must serve `components/index.html` for `/components/`;
  Vite dev and `vite preview` handle it, and a bare `/components` is covered by the middleware.
- The sheet and the app still share one token set, one palette and one build, which is what makes
  ADR-0019 and ADR-0025 enforceable: the catalogue is one URL away from the product that consumes it.
- If a real router ever lands in the app, it takes `/` only — the sheet's address is a build
  input, not a route.
