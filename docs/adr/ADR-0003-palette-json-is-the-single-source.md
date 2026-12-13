# ADR-0003 — `palette.json` is the single source of the five brand colours

**Status** Accepted · 2026-11-29

**Context.** Five colours were being retyped in `tailwind.config.js`, in covers, in the wordmark
and in mock data. They had already diverged once.

**Decision.** `src/lib/palette.json` holds them. Tailwind, `App.tsx`, `Wordmark` and `lib/books.ts`
import it. Hex values in `.tsx` fail the token guard.

**Consequences.** The UI accent is *derived*, not equal: `#4F5D43` in light mode to clear AA
contrast, Jet Stream in dark. Covers keep the exact palette because they are objects, not surfaces.
