# ADR-0068 — No emulators on this PC; GitHub's runners may still use one

**Status** Superseded by ADR-0095 · 2026-12-11

**Context.** ADR-0065's first end-to-end measurement of the Android client ran on an
Android 35 emulator on the developer's PC. That PC is also where every local test, build
and manual pass starts, and an emulator there is now a standing cost with no standing
benefit: the plain-Node suite, the types and a compile-only `assembleDebug` already prove
everything a local run proves except the feel of the real surface, which no emulator
settles anyway (the touch paths in `docs/BACKLOG.md` say so themselves). The decision is
the owner's, and it is deliberately scoped: this machine only. GitHub's runners are
someone else's computers; an emulator there costs the project minutes, not the PC, and
nothing here forbids CI from using one.

**Decision.**

- **Locally, no device emulator — for tests, builds or manual passes.** No Android
  emulator/AVD (or any other device emulator) is run on the developer's PC. The local
  Android verification ladder that replaces it is `typecheck:mobile`, the plain-Node
  `test:mobile` suite (no device, no emulator), and `expo prebuild` + `./gradlew
  assembleDebug` — compile-only, the same native-link proof CI's `mobile` job runs.
  Running the app locally means a physical Android device: the signed-APK pass in
  `docs/BACKLOG.md` absorbs ADR-0065's old emulator checklist whole.
- **The sanctioned local entrypoint that could boot an emulator is gone.**
  `mobile/package.json`'s `android` script (`expo run:android`, which picks or boots a
  connected emulator when no hardware is attached) is removed; no documented local
  command launches an emulator. `README.md`'s Android block now ends at the compile.
- **CI is exempt.** An emulator on GitHub-hosted runners remains allowed, here and in
  any future job. Today none runs — CI's mobile proof is the Node suite, the types and
  `assembleDebug` — and adding an emulator job there needs no one's permission beyond
  the usual PR; it simply must never be recreated as a local step.
- **Headless browsers and Xvfb are not device emulators.** Playwright's Chromium and
  the desktop shell's `xvfb-run` smoke, in CI and locally, are untouched by this ban;
  they virtualise a display, not a phone.
- **ADR-0067's "actually opened" keeps its teeth, with the venue named.** A signed
  release opened on a physical device locally, or opened by an emulator in a GitHub
  CI run, satisfies it. An opening in an emulator on this PC never does — that opening
  is the thing being retired, not a shortcut around the physical pass.

**Consequences.**

- ADR-0065's emulator measurement stands as the historical record of that pass; as a
  method it is superseded by this ADR. The first full run of the current build is the
  signed APK on the physical phone, checklist and verdict in one sitting.
- Local feedback loses the emulated end-to-end loop: a native change is proved to
  compile and to pass the pure-logic suites here, and proved to *run* only on hardware
  (or in CI, if a runner emulator is ever added). That trade is the decision, accepted
  with open eyes.
- Nothing in CI changes on this branch: no emulator job is added, and none is removed.
  The exemption is permission for the future, not a job in the present.
