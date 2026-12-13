## What

<!-- One or two sentences. What changes for the reader, the developer or the docs? -->

## Why

<!-- The problem, not the patch. If this touches a documented decision, link it. -->

## How to verify

<!-- Commands, steps, or what to look at. "It builds" is not verification. -->

```bash
npm run build
node scripts/check-links.mjs
npm run check:docs
```

## Checklist

- [ ] Branch off `main`, not worked on `main` directly
- [ ] One concern per PR — unrelated changes are separate PRs
- [ ] `npm run build` green locally
- [ ] Specimen added/updated if a component changed, README table updated
- [ ] New or changed decision recorded in `docs/adr/`, and listed in the `docs/DECISIONS.md` index
- [ ] Docs still true (`AGENTS.md`, `docs/*.md`) — a fact, one file
