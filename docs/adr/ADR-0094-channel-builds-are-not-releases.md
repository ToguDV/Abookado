# ADR-0094 — Channel builds are not releases

**Status** Accepted · 2026-12-13 · adds a channel beside ADR-0054's tag

**Context.** ADR-0067 made a signed release build, actually opened in the reader, a gate: R8 strips
what the Android reader instantiates by reflection, and only the release APK shows it. ADR-0068
keeps that check off this machine — no emulator runs locally — so the phone is where a native
reader change is proven, and until now the only build for that phone was a release tag.

Two cheaper-looking routes both fail the check. The debug APK CI already keeps is signed with the
debug key, so it cannot replace the installed release build: Android refuses the update, and
uninstalling to install it wipes the app's local SQLite store — the offline catalogue, its saved
books and its queued writes. And a debug build never runs R8 at all, so it cannot witness the
release-only crash the gate exists for. A pre-release tag costs a version bump, pages through
ADR-0054's tag-equals-package-version guard, and leaves a permanent public release for a build
that was only a question.

**Decision.**

- **`.github/workflows/nightly.yml` builds a channel APK and publishes nothing.** It runs on a
  daily schedule (04:17 UTC) and on `workflow_dispatch`; a dispatch may name any ref, which is how
  a branch is installed on the phone before a tag exists. The workflow is the branch's own copy,
  so testing a branch means merging `main` into it first.
- **It reuses the release recipe instead of a second one.** `npm run android:release` with the
  same `ANDROID_*` secrets `scripts/android/release.mjs` reads: same prebuild, same signing
  transform, same Gradle tasks. A channel build that packaged differently would prove the wrong
  artifact. It yields both an APK and an AAB, and only the APK is kept — a phone install needs
  nothing else.
- **The APK is an Actions artifact, not an asset.** `library-android-channel-<sha7>`, 14 days, and
  a summary naming its version and commit. There is no GitHub Release, no tag, no `SHA256SUMS`:
  the Releases page stays the record of what shipped (ADR-0054), and a channel build is a
  question.
- **`versionCode` stays the one `package.json` derives.** A run number or a timestamp there would
  outrank the next real release (`0.9.2` → 902), and Android would refuse the official APK as a
  downgrade — the channel would break the update path it exists to test. Two channel builds of one
  version share a versionCode and replace each other, which is the wanted behaviour.
- **Nothing writes `main`.** No job pushes, tags or dispatches another workflow; `permissions` is
  `contents: read`, and the ref is whatever the dispatcher chose.

**Rejected.**

- **A `--prerelease` tag.** ADR-0054 already decided a release is a tag and the tag is the package
  version; a beta tag either breaks that guard or ships a version nobody meant to publish, and it
  is public and permanent for a build whose only purpose is a look at the phone.
- **The debug APK CI uploads.** Its signature cannot replace the installed release app, its
  installation wipes the local store, and it skips R8 (ADR-0067).
- **Play Internal testing or Firebase App Distribution.** A real channel with in-place updates,
  but it adds a service, its credentials and its console to a single-owner project whose install
  path is one APK.
- **A second packaging script for the channel.** Two recipes drift; the gate is that the channel
  and the release are the same artifact.

**Consequences.**

- **A fix is opened on the phone before it is released**, and the same build that will ship is the
  one that was opened — the APK installs over the current app and keeps the server address, the
  token and the offline store, because the signature and versionCode match.
- **The artifact expires in 14 days.** A build still needed after that is dispatched again from
  the same commit, which costs one run and no tag.
- **A dispatch can build any branch's copy of the workflow with the release secrets.** Reaching it
  needs write access to this repository, which is already the capability to change what `main`
  builds; the channel adds no exposure to anyone who does not have that (ADR-0067's keystore rule
  is unchanged: the key still reaches only the runner's temp dir).
- **The schedule builds the default branch daily**, whether or not it moved, so the newest commit
  on `main` is always one download away. It publishes nothing and cancels an older build of the
  same ref.
