// Build the signed Android release artifacts (APK + AAB) and place them in
// dist-packages/ next to the desktop installers.
//
// Run by the `android` job in .github/workflows/release.yml (and usable by
// hand). The keystore arrives base64-encoded in ANDROID_KEYSTORE_BASE64, is
// decoded into the runner's temp dir — never into the workspace, so it can
// never be committed or uploaded as an artifact — and its path is handed to
// Gradle through ANDROID_KEYSTORE_PATH, which scripts/android/sign.mjs
// wires into the generated build.gradle. The other credentials travel as
// plain environment variables for the same reason.
//
// Everything else is the normal local flow: prebuild generates
// mobile/android/, the signing transform patches its build.gradle, and one
// Gradle invocation builds both artifacts.

import { spawnSync } from "node:child_process"
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { injectReleaseSigning } from "./sign.mjs"

const REQUIRED_ENV = [
  "ANDROID_KEYSTORE_BASE64",
  "ANDROID_KEYSTORE_PASSWORD",
  "ANDROID_KEY_ALIAS",
  "ANDROID_KEY_PASSWORD",
]

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..")

function fail(message) {
  throw new Error(message)
}

function requireEnv() {
  const missing = REQUIRED_ENV.filter((name) => !process.env[name])
  if (missing.length > 0) {
    fail(
      `missing required environment variable(s): ${missing.join(", ")} — ` +
        "in CI these come from the repository Secrets of the same names",
    )
  }
  if (!process.env.JAVA_HOME) {
    fail(
      "JAVA_HOME is not set — the release build needs JDK 17 " +
        "(actions/setup-java sets JAVA_HOME in CI)",
    )
  }
  const androidHome = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
  if (!androidHome) {
    fail(
      "ANDROID_HOME is not set — the release build needs the Android SDK " +
        "(setup-android sets it in CI)",
    )
  }
  return androidHome
}

function decodeKeystore() {
  const bytes = Buffer.from(process.env.ANDROID_KEYSTORE_BASE64, "base64")
  if (bytes.length === 0) {
    fail("ANDROID_KEYSTORE_BASE64 decoded to zero bytes — is it valid base64?")
  }
  // RUNNER_TEMP is the ephemeral dir GitHub provides per job; os.tmpdir() is
  // the local equivalent. Either way the keystore stays out of the repo.
  const dir = process.env.RUNNER_TEMP || tmpdir()
  const keystorePath = join(dir, "release.keystore")
  writeFileSync(keystorePath, bytes, { mode: 0o600 })
  return keystorePath
}

function run(command, args, options = {}) {
  console.log(`$ ${command} ${args.join(" ")}`)
  const result = spawnSync(command, args, {
    stdio: "inherit",
    ...options,
  })
  if (result.error) {
    fail(`could not run ${command}: ${result.error.message}`)
  }
  if (result.status !== 0) {
    fail(`${command} ${args.join(" ")} exited with status ${result.status}`)
  }
}

function copyArtifact(source, destination) {
  if (!existsSync(source)) {
    fail(`expected artifact not found after the Gradle build: ${source}`)
  }
  mkdirSync(dirname(destination), { recursive: true })
  copyFileSync(source, destination)
  console.log(`${source} -> ${destination}`)
}

function main() {
  const androidHome = requireEnv()

  const { version } = JSON.parse(
    readFileSync(join(rootDir, "package.json"), "utf8"),
  )
  if (!version) fail("package.json has no version to name the artifacts with")

  process.env.ANDROID_KEYSTORE_PATH = decodeKeystore()

  run("npm", ["--prefix", "mobile", "run", "prebuild"], { cwd: rootDir })

  const gradleFile = join(rootDir, "mobile/android/app/build.gradle")
  if (!existsSync(gradleFile)) {
    fail(`prebuild did not generate ${gradleFile} — refusing to continue unsigned`)
  }
  const before = readFileSync(gradleFile, "utf8")
  const after = injectReleaseSigning(before)
  if (after !== before) writeFileSync(gradleFile, after)
  console.log("sign.mjs: release signing injected into mobile/android/app/build.gradle")

  run("./gradlew", ["assembleRelease", "bundleRelease", "--no-daemon"], {
    cwd: join(rootDir, "mobile/android"),
    env: {
      ...process.env,
      JAVA_HOME: process.env.JAVA_HOME,
      ANDROID_HOME: androidHome,
    },
  })

  const outputs = join(rootDir, "mobile/android/app/build/outputs")
  copyArtifact(
    join(outputs, "apk/release/app-release.apk"),
    join(rootDir, `dist-packages/Library-${version}-android.apk`),
  )
  copyArtifact(
    join(outputs, "bundle/release/app-release.aab"),
    join(rootDir, `dist-packages/Library-${version}-android.aab`),
  )
}

try {
  main()
} catch (error) {
  console.error(`android release: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
