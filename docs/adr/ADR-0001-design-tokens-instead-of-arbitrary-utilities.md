# ADR-0001 — Design tokens instead of arbitrary utilities

**Status** Accepted · 2026-11-29

**Context.** A component sheet with 47 specimens drifts: someone writes `text-[13px]`, someone else
`text-[12.5px]`, and two months later the type scale is fiction.

**Decision.** The whole scale lives in `tailwind.config.js`. Tailwind's default type ramp is
**disabled**, so `text-xs`/`text-sm`/`text-base` literally do not exist. Arbitrary values are
banned by `scripts/check-tokens.mjs`, which runs inside `npm run build`.

**Consequences.** Adding a size means adding a token, which forces a deliberate decision and a
README row. The guard is a plain Node script, not an ESLint plugin, so it also covers `.tsx`
strings and inline styles; the cost is that it is regex-based and can be fooled by dynamic class
names — accept it, the alternative is a lint stack nobody maintains.
