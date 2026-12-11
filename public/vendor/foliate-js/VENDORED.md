# foliate-js (vendored)

Source: <https://github.com/johnfactotum/foliate-js> at commit
`78914aef4466eb960965702401634c2cb348e9b1` (MIT, see [LICENSE](./LICENSE)).

The engine is served as plain ES modules from `public/vendor/foliate-js/`, so the same
files work under the Vite dev server and in `dist/` without being bundled. The app imports
`view.js` lazily; the browser resolves its relative imports. 5.3 MB of pdf.js assets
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
5. `paginator.js` leaves a selection-handle drag alone and swipes less eagerly (ADR-0059,
   amended by ADR-0060). Once the browser reports the selection moving under a still-downed
   finger, the touch is a handle drag: no scroll, no snap — from the first move when the touch starts within
   48 px of a handle corner, before any selectionchange of the drag lands (ADR-0061: on
   a saturated phone that lag is the whole glitch, and the browser then resolves the
   handle against shifted layout). No selectionchange under a held
   finger turns the page at all — upstream's debounced `checkPointerSelection` answered a
   selection past the visible range with `prev()`/`next()` mid-gesture, and ADR-0059's guard
   (ignore the first change or two of a touch) did not survive a live input stream: a real
   drag accumulates changes within moments, measured on a CDP-touch harness with genuine
   browser selectionchanges (page identity moved backwards during a held-touch pause).
   Extending a selection across a page is now: lift, turn the page, continue. With
   `page-swipe="steady"` (the default; the app's reader setting) a swipe must travel past
   8 px before the page follows the finger — and the travel spent deciding is then repaid,
   so the page sits under the finger instead of lagging it — a gesture dominated by the
   cross-page axis (more than 1.5× the along-axis travel, so a thumb's natural diagonal arc
   still swipes) never engages, a lift slower than 0.2 px/ms gives no velocity, and a net
   travel of 15% of the page turns it at any speed; `page-swipe="sensitive"`
   restores the upstream thresholds (ADR-0062 retunes ADR-0059's 24 px / 0.5 px/ms, which
   made an ordinary slow swipe pull the page out and put it back). The selection rules
   apply in both modes: they fix a
   page jump, not a sensitivity. The lift's settle is also part of the patch (ADR-0063):
   the app sets the `animated` attribute (upstream's gate for its 300 ms slide, never set
   by this app until then, so every lift teleported — measured: settled in one frame, no
   intermediate position), the slide's duration scales with the travel left (90 ms plus
   210 ms per page), a flick eases out from the finger's speed while a slow lift settles
   easeInOut from rest, a new touch or scroll command cancels a slide still running, and
   `prefers-reduced-motion` makes it instant. A touch snap that commits past a section's
   edge does not slide onto the sentinel blank and cut: it loads the adjacent section,
   places its sentinel blank at the finger's partial travel into the old one, and slides
   the remainder into the first/last text page. Anchors (TOC, search, selection) stay
   instant, as upstream. The patch is commented inline.

## Offline precache

`public/sw.js` lists these modules in `ENGINE` so a book saved for offline opens on the first
visit: `view.js` imports the format handlers dynamically, and a precache of the entry point alone
would cache nothing it needs. Adding or removing a file here means updating that list.

`vendor/pdfjs/` is a second list in the same worker, `PDFJS`, and it is not precached at install:
it is 3.7 MB only a PDF reader needs, so it is warmed into the same cache when a PDF is **saved**
(ADR-0036). `PDFJS` is `pdf.mjs`, `pdf.worker.mjs`, the two style sheets and every file in
`standard_fonts/` — the first two are the renderer, the CSS is read at module load, and the fonts
are what a document using the standard 14 has no embedded copy of. `cmaps/` (169 files, 1.7 MB) is
left to the fetch handler's cache-on-use: pdf.js asks for the single table it needs, which caches
on the first online open of a CID-font document. Re-vendoring means regenerating `PDFJS` from
`ls vendor/pdfjs/standard_fonts/`, or a saved PDF loses its standard fonts offline.

Do not edit the other vendored files. Update by copying the same set from the new commit,
re-applying patches 1, 3, 4 and 5, deleting the maps, updating the `ENGINE` and `PDFJS` lists in
`public/sw.js`, and recording the new SHA here and in ADR-0021.
