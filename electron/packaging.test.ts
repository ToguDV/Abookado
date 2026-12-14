/*
 * The packaging contract for the three release platforms, read off the files
 * CI ships from: `electron-builder.yml`, the icon containers in
 * `electron/assets/`, the per-OS build scripts, and `release.yml`.
 *
 * None of this can be proven by building — the macOS dmg is made on a Mac
 * runner and the NSIS installer on a Windows one, so a Linux checkout cannot
 * make either — but the parts that fail silently are all text and bytes, and
 * they are checked here instead: that macOS is unsigned on purpose
 * (`identity: null`, `notarize: false`, spelled out so a leg never half-signs),
 * that Windows installs per-user with an Abookado shortcut, that both icon
 * files parse and carry the sizes their builders insist on, and that the
 * release workflow is a three-OS matrix whose publish job needs every leg and
 * whose tag guard and release-write token are where they were. A regression
 * in any of those is a release that publishes the wrong thing, or nothing,
 * and breaks at tag time — the one moment nobody is watching a screen.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')
const readBytes = (path: string) => readFileSync(join(ROOT, path))

/** The lines of one top-level YAML section, up to the next section or the end. */
function section(yaml: string, name: string): string {
  const start = yaml.indexOf(`\n${name}:`)
  assert.notEqual(start, -1, `no ${name}: section`)
  const rest = yaml.slice(start)
  const next = rest.slice(1).search(/\n[a-z][\w-]*:/)
  return next === -1 ? rest : rest.slice(0, next + 1)
}

/** Width and height out of a PNG's IHDR, or a failure naming the entry. */
function pngSize(data: Buffer, where: string): [number, number] {
  assert.deepEqual([...data.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], `${where} is not a PNG`)
  return [data.readUInt32BE(16), data.readUInt32BE(20)]
}

const builder = read('electron-builder.yml')

test('the Linux targets are still the Linux targets', () => {
  const linux = section(builder, 'linux')
  assert.match(linux, /- deb/)
  assert.match(linux, /- appimage/)
  assert.match(linux, /icon: electron\/assets\/icon\.png/)
  /* stated, not derived from `.git/config`: a linked worktree has no such file
     for the deb's HomePage, and the build fails there without this */
  assert.match(builder, /homepage: https:\/\//)
})

test('macOS builds a dmg from the icns, unsigned on purpose', () => {
  const mac = section(builder, 'mac')
  assert.match(mac, /target:\s*\n\s*- dmg/)
  assert.match(mac, /icon: electron\/assets\/icon\.icns/)
  assert.match(mac, /category: public\.app-category\.books/)
  /* the two lines that keep CI from hunting a keychain it does not have */
  assert.match(mac, /identity: null/)
  assert.match(mac, /notarize: false/)
})

test('Windows builds the NSIS installer from the ico', () => {
  const win = section(builder, 'win')
  assert.match(win, /target:\s*\n\s*- nsis/)
  assert.match(win, /icon: electron\/assets\/icon\.ico/)
  /* no signing is configured, and none is implied by an empty block */
  assert.doesNotMatch(win, /signtoolOptions:|cscLink:|certificateFile:/)
})

test('the product is named Abookado, in every installer and window', () => {
  assert.match(builder, /^appId: dev\.abookado\.desktop$/m)
  assert.match(builder, /^productName: Abookado$/m)
  assert.match(builder, /^\s+desktopName: abookado-desktop$/m)
  assert.match(section(builder, 'linux'), /executableName: abookado-desktop/)
  assert.match(section(builder, 'deb'), /packageName: abookado-desktop/)
})

test('the installer is assisted, per-user, and shortcuts as Abookado', () => {
  const nsis = section(builder, 'nsis')
  assert.match(nsis, /oneClick: false/)
  assert.match(nsis, /perMachine: false/)
  assert.match(nsis, /allowToChangeInstallationDirectory: true/)
  assert.match(nsis, /shortcutName: Abookado/)
})

test('every platform names its artifact with version and arch', () => {
  for (const name of ['linux', 'mac', 'win']) {
    assert.match(
      section(builder, name),
      /artifactName: \$\{productName\}-\$\{version\}-\$\{arch\}\.\$\{ext\}/,
      `${name}: artifactName`,
    )
  }
})

test('no platform invents a signing credential', () => {
  /* signing arrives as CI secrets when the owner buys certificates (ADR-0056),
     never as keys in this file */
  assert.doesNotMatch(builder, /CSC_|APPLE_ID|APPLE_API|certificateFile|password/i)
})

test('the icns parses, and carries the 1024 the macOS builder builds from', () => {
  const icns = readBytes('electron/assets/icon.icns')
  assert.equal(icns.subarray(0, 4).toString('latin1'), 'icns')
  assert.equal(icns.readUInt32BE(4), icns.length, 'the header promises the file length')

  const expected: Record<string, number> = {
    icp4: 16,
    icp5: 32,
    icp6: 64,
    ic07: 128,
    ic08: 256,
    ic09: 512,
    ic10: 1024,
    ic11: 32,
    ic12: 64,
    ic13: 256,
    ic14: 512,
  }
  const found: string[] = []
  for (let at = 8; at < icns.length;) {
    const type = icns.subarray(at, at + 4).toString('latin1')
    const length = icns.readUInt32BE(at + 4)
    const size = pngSize(icns.subarray(at + 8, at + length), type)
    assert.deepEqual(size, [expected[type], expected[type]], `${type} is ${expected[type]}px`)
    found.push(type)
    at += length
  }
  assert.deepEqual(found, Object.keys(expected))
})

test('the ico parses, and carries the 256 the Windows builder insists on', () => {
  const ico = readBytes('electron/assets/icon.ico')
  assert.equal(ico.readUInt16LE(0), 0, 'reserved')
  assert.equal(ico.readUInt16LE(2), 1, 'type: icon, not cursor')
  const count = ico.readUInt16LE(4)

  const sizes: number[] = []
  for (let index = 0; index < count; index += 1) {
    const at = 6 + index * 16
    const size = ico[at] === 0 ? 256 : ico[at]
    assert.equal(ico[at + 1], ico[at], 'square')
    assert.equal(ico.readUInt16LE(at + 4), 1, 'planes')
    assert.equal(ico.readUInt16LE(at + 6), 32, 'bits per pixel')
    const length = ico.readUInt32LE(at + 8)
    const offset = ico.readUInt32LE(at + 12)
    assert.ok(offset + length <= ico.length, `${size}px entry fits the file`)
    assert.deepEqual(pngSize(ico.subarray(offset, offset + length), `${size}px`), [size, size])
    sizes.push(size)
  }
  assert.deepEqual(sizes, [16, 24, 32, 48, 64, 128, 256])
})

test('the desktop png is a 512 dock icon', () => {
  /* the web-install surface (public/icons) is gone with the PWA; the desktop
     keeps the only copy, so this pins its size and not a second name */
  assert.deepEqual(pngSize(readBytes('electron/assets/icon.png'), 'icon.png'), [512, 512])
})

test('one generator writes every desktop icon, and no install surface', () => {
  const icons = read('scripts/make-icons.mjs')
  assert.match(icons, /icon\.icns/)
  assert.match(icons, /icon\.ico/)
  assert.match(icons, /electron\/assets/)
  assert.doesNotMatch(icons, /public\/icons/)
})

test('the dev loop resolves the Electron binary through path.txt', () => {
  const dev = read('scripts/desktop-dev.mjs')
  assert.match(dev, /node_modules\/electron\/path\.txt/)
  assert.doesNotMatch(dev, /['"`]node_modules\/electron\/dist\/electron['"`]/)
})

test('each OS has its own build script, named after its target', () => {
  const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> }
  assert.match(scripts['desktop:build'], /electron-builder --linux deb appimage/)
  assert.match(scripts['desktop:build:mac'], /electron-builder --mac dmg/)
  assert.match(scripts['desktop:build:win'], /electron-builder --win nsis/)
  for (const name of ['desktop:build', 'desktop:build:mac', 'desktop:build:win']) {
    assert.match(scripts[name], /desktop:assets && npm run desktop:bundle/, `${name} builds both bundles first`)
    /* the builder never publishes: release.yml's publish job owns the upload,
       and left to its defaults electron-builder goes hunting for GH_TOKEN on
       a tagged CI run and fails every leg before an installer exists. The
       policy is a CLI flag — in electron-builder.yml `publish:` means the
       provider configuration, and `never` there becomes a provider name. */
    assert.match(scripts[name], /--publish never/, `${name} tells the builder not to publish`)
  }
})

test('the release is a three-OS matrix, and publishes when every leg lands', () => {
  const release = read('.github/workflows/release.yml')

  for (const os of ['ubuntu-latest', 'macos-latest', 'windows-latest']) {
    assert.match(release, new RegExp(`os: ${os.replace('-', '\\-')}`), os)
  }
  assert.match(release, /fail-fast: false/)
  for (const script of ['desktop:build', 'desktop:build:mac', 'desktop:build:win']) {
    assert.ok(release.includes(`npm run ${script}`), script)
  }

  /* the Android client went with its leg, and the matrix is the whole of the
     packaging: a fourth entry, its runner or its installer extension here is
     the deletion quietly undoing itself */
  assert.doesNotMatch(release, /android/i)
  assert.doesNotMatch(release, /\.apk\b|\.aab\b/)
  const legs = [...release.matchAll(/build: npm run (desktop:build[\w:-]*)/g)].map((leg) => leg[1])
  assert.deepEqual(
    legs,
    ['desktop:build', 'desktop:build:mac', 'desktop:build:win'],
    'the three OS legs, and no other build',
  )

  assert.match(release, /^\s*needs: \[package\]$/m)
  assert.match(release, /uses: actions\/upload-artifact@v4/)
  assert.match(release, /uses: actions\/download-artifact@v4/)
  assert.match(release, /merge-multiple: true/)
  /* one sums file over every installer extension, deb to exe */
  assert.match(
    release,
    /sha256sum \*\.deb \*\.AppImage \*\.dmg \*\.exe > SHA256SUMS/,
  )

  /* the guard, the single-writer token and the no-dispatch rule ADR-0054 set */
  assert.match(release, /The tag is the package version/)
  assert.match(release, /shell: bash/)
  /* the trigger, not the word: the header comment names the absent dispatch */
  assert.doesNotMatch(release, /^\s*workflow_dispatch:/m)
  assert.match(release, /concurrency:/)
  assert.ok(
    release.indexOf('contents: read') < release.indexOf('contents: write'),
    'the write token belongs to the publish job, below the file-wide read',
  )
  /* and no signing secret is consumed anywhere it does not publish with */
  assert.doesNotMatch(release, /CSC_|APPLE_|WIN_CSC|signtool/i)
})
