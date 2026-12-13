# ADR-0054 — A release is a tag: `release.yml` packages what CI already proved

**Status** Accepted · 2026-12-10

**Context.** The first release (v0.1.0) was cut by hand: `npm run desktop:check`, a clean
`dist-packages/`, `npm run desktop:build`, `sha256sum *.deb *.AppImage > SHA256SUMS`, an annotated
tag, and `gh release create` with the three files. It worked — the deb carried
`Package: library-desktop` 0.1.0 with a 326 kB asar and the sums verified — and it depended
entirely on the person at the keyboard remembering the order, running it on a machine that
already had the Electron runtime, and typing a tag that matched `package.json`. PR CI deliberately
never packages (the desktop job builds the two bundles and smokes the window), so the one build
that ships was the one build nothing checked.

**Decision.** `.github/workflows/release.yml`, triggered only by a `v*.*.*` tag push:

1. **The tag must be the package version.** electron-builder names the artifacts from
   `package.json`'s `version` (`electron-builder.yml`'s `artifactName`), while the tag is typed
   by hand. The first step compares the two and fails the run on a mismatch, before anything
   builds — a v0.2.0 tag over a 0.1.0 `package.json` would otherwise publish 0.1.0 binaries
   under a 0.2.0 name.
2. **`desktop:check`, then the same `desktop:build` a local release runs.** No second packaging
   recipe to drift from the manual one that cut v0.1.0. The window smoke is not repeated: ci.yml
   already opened this exact commit on the pull request that merged it.
3. **`SHA256SUMS` over the deb and the AppImage, then publish with `gh`.** The runner ships `gh`,
   so no third-party release action joins the trusted list for a job whose whole input is a tag.
   `contents: write` is granted to this workflow alone — ci.yml stays read-only. A re-run finds
   the existing release and replaces its assets (`--clobber`) instead of erroring on the
   duplicate, and the concurrency group never cancels a release mid-upload.

**Consequences.**

- **Releasing is a bump by PR, a merge, and a tag push** (README § Desktop app). The releaser's
  machine no longer matters: the runner downloads Electron and builds from the tagged commit,
  and `SHA256SUMS` records which bytes shipped either way.
- **There is no `workflow_dispatch`.** A dispatch starts from a chosen ref and would fail the
  version guard confusingly from anything but the tag; the Actions tab's re-run replays the tag
  run with the guard intact.
- **The workflow's first real run is the next version bump.** Until then it is verified by
  reading it and by its guard failing on a wrong ref. The publish path itself was proven by hand
  for v0.1.0 with the identical commands — which is the point of encoding them rather than
  inventing new ones.
