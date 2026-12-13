# ADR-0006 — The sheet simulates upload and reading on purpose

**Status** Accepted · 2026-11-29

**Context.** The natural next step after a component sheet is "make it real", which would mean a
parser, a store and a PDF engine inside the catalogue.

**Decision.** Upload progress is a timer; the reader preview is text bars on hard-coded pages; the
library is 12 mock books. Documented as simulated in the README and in `AGENTS.md`.

**Consequences.** `src/` stays a design artefact that renders instantly with no fixtures. The real
pipeline lives in the app; the engine was validated separately in `spike/` instead of polluting
the catalogue.
