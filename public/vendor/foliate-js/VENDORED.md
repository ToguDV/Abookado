# foliate-js (vendored)

Source: <https://github.com/johnfactotum/foliate-js> at commit
`78914aef4466eb960965702401634c2cb348e9b1` (MIT, see [LICENSE](./LICENSE)).

The engine is served as plain ES modules from `public/vendor/foliate-js/`, so the same
files work under the Vite dev server and in `dist/` without being bundled. The app imports
`view.js` lazily; the browser resolves its relative imports. 5.7 MB of pdf.js assets
(`pdf.mjs`, the worker, CMaps and standard fonts) live under `vendor/pdfjs/`.

## Patches

1. `pdf.js` resolves its assets from a static base and restores the trailing slash; the
   original template-literal `new URL` is what broke the Vite build (ADR-0009). The patch
   is commented inline.
2. `vendor/pdfjs/*.map` is not copied. The source maps are 7.3 MB of dead weight and the
   old Vite glob tried to import them as modules.
3. `fixed-layout.js` gives each page document the painter `view.js` draws through: it dispatches
   `create-overlayer`, `attach` puts the SVG over the page, `getContents()` answers
   `{ index, overlayer, doc }`, and a page re-rendered by its handler (pdf.js) gets a **new**
   painter instead of a `redraw()` over ranges its rebuild killed. Without it a fixed-layout page
   has nowhere to paint an annotation, and nothing throws — the draw is simply skipped (ADR-0034).
4. `pdf.js` clears the page's `.textLayer` before rebuilding it. This handler used to append a
   second copy on every zoom; the old spans stayed in the document at the old scale, so a CFI
   built against them pointed at text that was no longer where it was drawn (ADR-0034).

## Offline precache

`public/sw.js` lists these modules in `ENGINE` so a book saved for offline opens on the first
visit: `view.js` imports the format handlers dynamically, and a precache of the entry point alone
would cache nothing it needs. Adding or removing a file here means updating that list. The 5.3 MB
under `vendor/pdfjs/` is deliberately not precached; it caches itself the first time a PDF is
opened (ADR-0031).

Do not edit the other vendored files. Update by copying the same set from the new commit,
re-applying patches 1, 3 and 4, deleting the maps, updating the `ENGINE` list in `public/sw.js`,
and recording the new SHA here and in ADR-0021.
