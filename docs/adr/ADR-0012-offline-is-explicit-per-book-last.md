# ADR-0012 — Offline is explicit per book, last write wins

**Status** Accepted · 2026-11-29 · the web half retired by ADR-0064; offline reading is the
Android app's (ADR-0065)

**Context.** "PWA" can mean anything from an installable shell to a fully offline catalogue.
Precaching everything is impossible (340 MB today) and full offline sync needs conflict resolution.

**Decision.** The shell loads offline. A book is available offline only when explicitly saved, and
its bytes are cached client-side. Progress is last-write-wins with a timestamp.

**Consequences.** No merge UI, no vector clocks, no operation log. The cost is that reading the
same book on two devices offline loses one side's progress; acceptable for a single reader.

**Amended by ADR-0023.** A write captured before the stored one is refused instead of overwriting
it, and the capture time lives in its own column.
