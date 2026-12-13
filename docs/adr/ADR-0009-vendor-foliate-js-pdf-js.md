# ADR-0009 — `vendor/foliate-js/pdf.js` is patched for Vite

**Status** Accepted · 2026-11-29

**Context.** Its line 1 resolved pdf.js assets with ``new URL(`vendor/pdfjs/${path}`, import.meta.url)``.
Vite's `assetImportMetaUrl` plugin turns that dynamic form into an import glob that eagerly imports
every sibling — including `.map` JSON files, which the browser refuses to load as modules. Opening
a PDF returned **500**, then a MIME error, then a worker 404. Three failures, one root cause.

**Decision.** Patch the vendored file: resolve against a static base, and restore the trailing slash
that Vite drops when rewriting the URL. Delete the vendored source maps (7.4 MB of dead weight).
Both patches are commented inline in the file.

**Consequences.** PDF works in dev. A production build still needs `vendor/pdfjs/` reachable as
static assets; that is an open gap, and the reason re-vendoring requires re-running the spike.
