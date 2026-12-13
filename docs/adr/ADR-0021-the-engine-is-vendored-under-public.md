# ADR-0021 — The engine is vendored under `public/`, loaded as a module script

**Status** Accepted · 2026-11-29 · the reader's file source is amended by ADR-0033

**Context.** ADR-0015 removed foliate-js with the prototype and said to bring it back when the
application that consumes it exists. The application now exists: the catalogue has covers,
the file route serves authenticated bytes (ADR-0020), and the first real screen after the
library is the reader. The engine is pinned at `78914aef`, is plain ES modules, and its
`pdf.js` needs the two patches from ADR-0009 and the pdf.js assets next to it.

**Decision.**

- **Vendored at `public/vendor/foliate-js/`**, not bundled. `view.js`, the format modules,
  `epubcfi.js`, `overlayer.js`, `progress.js`, the ZIP/FFLATE helpers and the pdf.js assets
  (minus 7.3 MB of source maps) are copied as-is; `LICENSE` is kept and `VENDORED.md` records
  the SHA, the patches and the update procedure.
- **Loaded with a module `<script>`**, not `import()`. Vite's dev server appends `?import` to
  every dynamic import, and a file in `public/` answers that with a 500 ("should not be
  imported from source code"). A script tag is what a public asset is for, is cached by the
  browser, and works unchanged in `dist/`, where Vite copies `public/` verbatim.
- **The reader is a screen, not a modal.** `ReaderScreen` replaces the library at
  `?book=<id>`; that query string is the first URL the app needed (ADR-0019 predicted it). No
  router was added; `popstate` and `pushState` are the whole mechanism.
- **The sheet components are the reader UI.** `ReaderToolbar` gained optional
  `counter`/`unit`/`canPrev`/`canNext`/`onDecrease`/`onIncrease`; `TableOfContents` accepts
  chapters without a printed page number; `ReaderSettings` gained a `pdf` variant that shows
  only zoom. Their specimens keep the original behaviour.
- **PDF and fixed-layout EPUB are canvases.** Only `zoom` is applied. Flowable EPUB/AZW3 get
  the margin and gap attributes plus an after style sheet with `!important` for background,
  ink, link colour, text size and line height; the publisher's typeface and details survive.
- **Listeners are attached before `open`.** `load`, `relocate` and the overlay events are
  registered on the element before `await view.open(file)`, because the first section's
  events fire during `open` (ADR-0015).
- **The file is downloaded whole.** `downloadBookFile` reads the response stream to report
  progress, then hands a `File` to the engine. Range requests remain a later decision
  (ADR-0014, ADR-0020).
- Settings persist under `library-reader-settings`; PDF zoom has its own key,
  `library-reader-zoom`, so changing EPUB type size cannot make a PDF open at 140%.

**Consequences.**

- 5.6 MB of public assets, lazy-loaded only when a book is opened; `vite build` copies them
  and does not fingerprint them. The production asset gap in ADR-0009/ADR-0015 is closed.
- Updating the engine means copying the same set from the new commit, re-applying the
  `pdf.js` patch, deleting the maps and updating `VENDORED.md` and this ADR.
- The sheet stays simulated: the specimen `BookPage` is not the reader and must not import
  the engine.
- The reader has no progress or annotations yet; that is the next delivery (step c), and the
  reader now has the right place to add them.
