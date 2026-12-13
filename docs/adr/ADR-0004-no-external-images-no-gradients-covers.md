# ADR-0004 — No external images, no gradients; covers are generated

**Status** Accepted · 2026-11-29

**Context.** A library UI needs book art. Fetching covers means an external dependency, an API key,
a cache and a legal grey area.

**Decision.** Covers are generated from the palette: a type treatment plus one linear motif. No
`<img>` from the network, no gradients anywhere in the interface.

**Consequences.** Zero network cost and perfect light/dark behaviour; the app will need a real
cover path later (`CoverArt` swaps to `<img>` keeping `aspect-cover` and the ring), plus extracted
cover caching on the server.
