# ADR-0002 — 12 px is the typographic floor

**Status** Accepted · 2026-11-29

**Context.** Earlier steps (`micro` 6 px, `tiny` 7 px, `label` 8 px) rendered text that was
decoration pretending to be content.

**Decision.** Nothing in the interface renders below 12 px. Those steps were folded into
`eyebrow` and `body`, and the fluid cover/page sizes carry a `clamp()` minimum of 12 px.

**Consequences.** Dense small text uses `eyebrow` (12 px, mono, caps) instead of shrinking.
The one exception is behavioural: below ~72 px of cover width, `CoverArt` drops its lettering
entirely rather than shrinking further.
