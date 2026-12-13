# ADR-0016 — Selective CI, and a protected `main`

**Status** Accepted · 2026-11-29 · the `test` job it anticipated is ADR-0030

**Context.** There are no tests to run: the only checks are the build-time guards (token guard,
`tsc --noEmit`, bundling) and, now, the documentation links. Running the full build on every
Markdown edit spends minutes to prove nothing, while path-filtered workflows have a well-known
failure mode — if the trigger does not fire, the required check never reports and the PR waits
forever.

**Decision.** One workflow, three jobs. `changes` diffs the branch against its base and publishes
`code` / `docs`; `build` and `docs` are guarded by that decision. The workflow itself has no
`paths:` trigger, so the checks always report and a PR can never hang. The `build` job does not
call `npm run build` — it runs the token guard, `tsc --noEmit` and `vite build` as three steps,
because one combined log hides which invariant broke.

`main` is protected: pull request required (no approvals, it is a single user), squash merge only,
linear history, no force pushes, no deletions, and the `build` / `docs` checks required.

**Consequences.**

- A docs-only change costs a few seconds (`docs`), a code change costs a full build (`build`), and
  neither job runs work it cannot use.
- Adding a file type that belongs to neither group means extending the regex in `.github/workflows/ci.yml`.
  That is the one place the classification lives, on purpose.
- Skipped jobs report as success, so required checks work with the guard conditions.
- No tests means `build` is the only real gate. When the application lands it needs a `test` job
  with the same detection, not a fourth workflow.
- Branch protection binds agents too: they authenticate as the owner, and admin bypass is disabled.
  If it ever needs to be lifted for an emergency, it is a repository setting, not a commit.
