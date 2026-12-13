# Deployment

Running and shipping the deployment: the compose stack, the backup and restore recipes, the proxy in
front of it, what it measures, and how a release is cut. Using the app — the library screen, the reader,
the Android client, the desktop window — is [`README.md`](../README.md); the routes it answers
are [`API.md`](./API.md); why it is shaped this way is [`DECISIONS.md`](./DECISIONS.md).

## Docker

`docker-compose.yml` describes the deployment the constraints describe: one container, one volume,
and your own reverse proxy in front of it (ADR-0049).

```bash
docker compose up -d --build
# once: the single credential, typed blind (the image ships no credential)
docker compose exec api node server/scripts/create-user.js

# app at http://localhost:8787 · sheet at http://localhost:8787/components
docker compose logs -f api
```

- **`api`** — the esbuild bundle (`npm run build:server`), not the TypeScript sources: `node
  server/index.js`, `NODE_ENV=production`, `/data` as the only volume, no TypeScript loader and
  none of the browser's dependencies in the tree. It also serves the built client: `/` and
  `/components` come from `dist/` in the image, `/api` from Fastify, gzip from `@fastify/compress`
  (ADR-0049).
- **`library-data`** — the named volume behind `DATA_DIR`: `library.db` plus `books/`, addressed
  by the digest of the bytes it holds, and `covers/`, one whole file per book replaced by rename.
  The database is in WAL mode, so it has its own backup recipe below instead of a `tar` of the
  whole volume.

The port is **loopback** (`127.0.0.1:8787`) and the project's network has a stable name
(`library`, or `LIBRARY_NETWORK`). That is not decoration: with `TRUST_PROXY=true` the address the
login throttle counts comes from `X-Forwarded-For`, so the proxy has to be the only way in —
published on every interface, anyone who reaches the port picks their own throttle key with a
header.

### Backups

`library.db` and its `-wal` are one logical database: a `tar` of the running volume reads them at
two different instants, and a restore whose log does not match the file it was archiving silently
drops every write still in that log (ADR-0074). So the recipe copies the files that are frozen and
asks SQLite for a snapshot of the one that is not — `books/` is content-addressed and never rewritten,
and a cover is replaced by an atomic rename, so a walk sees the old jacket or the new one, never half
of one (ADR-0075).

```bash
# the database, from inside the container, while the API keeps serving; the
# SQLite online backup API replaces a previous snapshot of the same name
docker compose exec api node --input-type=commonjs -e "new (require('better-sqlite3'))('/data/library.db').backup('/data/backup.db').then(() => process.exit(0))"

# the snapshot, beside the files that are frozen and safe to walk
docker run --rm -v library_library-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/library.tgz -C /data backup.db books covers

# a restore is verified, not assumed. First the archive itself: the compressed
# stream has to decompress whole, which a transfer that stopped early does not
docker run --rm -v "$PWD":/backup alpine gzip -t /backup/library.tgz

# then the database the archive carries: unpack it and let SQLite read that
# copy, never the live database beside it, which would pass whatever the
# archive holds
docker compose exec api mkdir -p /tmp/restore
docker compose cp ./library.tgz api:/tmp/restore/library.tgz
docker compose exec api tar xzf /tmp/restore/library.tgz -C /tmp/restore backup.db
docker compose exec api node --input-type=commonjs -e "console.log(new (require('better-sqlite3'))('/tmp/restore/backup.db', { readonly: true }).pragma('integrity_check'))"
docker compose exec api rm -rf /tmp/restore

# the snapshot itself is scratch: the archive is the backup
docker compose exec api rm /data/backup.db
```

Stopping the container is the other safe shape: shutdown checkpoints the log into `library.db`
before the process exits, so the three paths can be copied as they lie. They are the whole library
only because that stop was clean, though: a container that was killed, or whose host lost power,
leaves `library.db-wal` behind and `library.db` on its own is then missing the tail of the writes.
`docker compose start` replays that log; stop it again cleanly before copying — and if a
`library.db-wal` is still there afterwards, the stop was not clean and the snapshot recipe above is
the one to use.

```bash
docker compose stop api
docker run --rm -v library_library-data:/data -v "$PWD":/backup alpine \
  tar czf /backup/library.tgz -C /data library.db books covers
docker compose start api
```

### Restore

The archive is the library: the database it carries, plus the `books/` and `covers/` the volume
already holds. A restore replaces the database and keeps those files — a book's bytes are addressed
by their own digest, and a cover is a whole file under a name that survives a rewrite — so the ones
on disk are the bytes the restored rows name.

```bash
# 1. nothing may be writing while the database is swapped
docker compose stop api

# 2. the archive's snapshot becomes the live database, and the old one leaves
#    with its log: a `-wal`/`-shm` belongs to the file it was written against,
#    and SQLite discards a log whose salts do not match, silently (ADR-0074),
#    so the restored database starts without one. The `chown` is to the image's
#    own user, because `tar` run as root restores the archive's ownership
docker run --rm --user root -v library_library-data:/data -v "$PWD":/backup:ro library-api sh -c '
  tar xzf /backup/library.tgz -C /data backup.db &&
  rm -f /data/library.db /data/library.db-wal /data/library.db-shm &&
  mv /data/backup.db /data/library.db &&
  chown node:node /data/library.db'

docker compose start api
```

`books/` and `covers/` are not extracted on purpose: the volume's files stay as they are. Onto an
empty volume, drop the member name to unpack them too — a book is named by the digest of its own
bytes, so restoring them beside the database is the same bytes rather than a merge.

Then verify: `docker compose ps` healthy (the image's own healthcheck), `/api/health` answering, and
one book open — its shelf entry and its pages come from the restored database, its bytes from the
files that were never moved.

### Durability

**A write is durable when its answer leaves the server.** WAL stays, and `synchronous = FULL`
fsyncs the log before a commit is acknowledged: a queued annotation the phone deleted on a 2xx
(`mobile/lib/offline/sync.ts`) cannot be a frame a power cut rewinds. Shutdown folds the log back
with `wal_checkpoint(TRUNCATE)`. `server/db.test.ts` pins the pragmas plus that checkpoint: a second
connection is held open across the close, so the checkpoint and not the last-connection close is
what the test proves (ADR-0074; the recipe is § Backups).

### Your own proxy

TLS, the domain and HTTP/2 belong to what already runs on the box; a second proxy in the compose
would be a container to build, pin and update for no behaviour. Two shapes, depending on where yours
runs.

**Nginx Proxy Manager, in a container** (the usual case): join its network to this one, then proxy to
the service name.

```yaml
# in NPM's compose.yaml, on the app service
services:
  app:
    networks: [library]

networks:
  library:
    external: true   # created by this project's `docker compose up`
```

| Field | Value |
| --- | --- |
| Domain Names | `library.example.com` |
| Forward Hostname / IP | `library` — the service name on the shared network |
| Forward Port | `8787` |
| Websockets Support | off — nothing here upgrades |
| Block Common Exploits | on |
| SSL | request a certificate, **Force SSL** on, HTTP/2 on |

**A proxy on the host** (native nginx/Caddy, or NPM with host networking) uses
`http://127.0.0.1:8787` and needs nothing else.

Then set `COOKIE_SECURE=true` in `.env` and `docker compose up -d`; `TRUST_PROXY` is already `true`
in the compose.

Two lines in *Advanced → Custom Nginx Configuration* are worth carrying:

```nginx
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;  # append the peer, never prepend
proxy_request_buffering off;   # stream to the container instead of spooling 200 MB to disk
```

The first is not an optimisation. With `TRUST_PROXY=true` the login throttle counts the **last**
entry of `X-Forwarded-For` — the address the proxy appended — so a config that prepends the
client's own value ahead of it lets the client pick its own throttle key. NPM's default appends;
a hand-written file has to say so. Two consequences worth knowing: two proxies in front share one
budget, because the last entry is the inner proxy (fail-closed — the spent budget still admits one
attempt every ninety seconds, ADR-0048), and a proxy that sets no header at all makes every client
share the proxy's address, so the throttle stops telling clients apart.

The body-size limit is usually fine already: NPM ships `client_max_body_size 2000m` in its `http`
block. Plain nginx defaults to 1 MB, and then an import answers `413` from the proxy before the API
ever sees it — set it to at least `MAX_UPLOAD_MB`.

### Upgrading from the two-container stack

Before this change the compose ran `api` + `web` (nginx) and published **8080**. The `web` service
does not exist any more, and `docker compose up` does not remove a service that vanished from the
file: it stays behind as an orphan, holding its port and happily serving the old client.

```bash
docker compose down --remove-orphans   # takes the old `web` with it
# and delete WEB_MEMORY / WEB_CPUS from .env, plus LIBRARY_PORT=8080 if you set one
git pull
docker compose up -d --build
```

Then repoint the proxy host at the port or the network above, and set `COOKIE_SECURE=true`. A browser
client picks the new build up on its next load; offline reading is the Android app's (ADR-0064).

The image is built in stages (`Dockerfile`), and the limits live in compose, so the same image runs
on a laptop and on the 2 GB VPS (`API_MEMORY`, `API_CPUS`, `LIBRARY_PORT`, `LIBRARY_NETWORK`; see
[`.env.example`](../.env.example)). Measured behaviour under those limits is in
[Measured on the deployment](#measured-on-the-deployment) — the API's numbers under the
ceiling, the static path on a workstation.

`scripts/docker-smoke.sh` is the deployment's own check — the two surfaces, the asset MIME types a
browser refuses to guess, a 404 that must not be the shell, the session door, an import, a byte
range that carries no encoding — and CI runs it against the built image. It stops at the container:
whatever sits in front of it is that proxy's own promise.

## Measured on the deployment

The table below was measured on a 12-core build host under the compose limits, with a 3,300-book
library and sixteen concurrent clients for fifteen seconds, **through the nginx tier ADR-0049
retires**. The API is the same image and the same code, so its cost per request stands; the
per-second figures crossed one more hop than the current deployment has, which makes them a floor
rather than a ceiling. `perf/` is how to replace them.

| | 512 MB / 1 core | 128 MB / 0.25 core |
| --- | --- | --- |
| `GET /api/health` | 4,720 req/s | 1,483 req/s |
| `GET /api/books?limit=60` | 512 req/s · p50 30 ms | 112 req/s · p50 109 ms |
| `GET /api/books?q=book` (every title matches) | 159 req/s · p50 98 ms | 37 req/s · p50 409 ms |
| shelf + detail + cover + progress, one client's mix | 811 req/s | 169 req/s |
| `GET /api/books/:id/file` (a whole EPUB) | 2,188 req/s | 384 req/s |
| `PUT …/progress` | 1,885 req/s | — |

No phase produced an error, a 5xx, a dropped connection or an OOM kill, and the cgroup's peak
stayed under the ceiling in all of them (82 MB of a 128 MB cap, 127 MB of 512 MB). The process
itself grows with the work, not the library.

A real Chromium against the same 128 MB / 0.25 core stack: sign in and the shelf in 1.2 s, an EPUB
opens in 1.1 s, and the 2 MB PDF paints its first page in 1.1 s over **eight** `206` responses,
and no request fails. That check is `perf/browser.mjs`, and it is the one that found the
deployment bug below. (Measured while the PWA existed; the worker it then exercised is retired
— ADR-0064 — and the API numbers are unaffected.)

The container that now serves both surfaces: **326 MB image**, **~30 MB** of its 512 MB ceiling at
boot (cgroup `memory.current`/`memory.peak`, page cache counted) and **44 MB** after a page load,
**1.1 s** from `docker start` to `Server listening` (measured 2026-12-02 on a 12-core workstation,
`--memory 512m`, empty volume). Its own healthcheck probes `/api` and `/`: a healthy API with an
unserved client is a deployment that answers 404 for the app.

What costs CPU, per request, read from the container's own `cpu.stat`:

- `GET /api/books` first page: **1.8 ms** at 300 books, **~2–2.4 ms** at 3,300 with the search index
  in place (ADR-0046). The page is a keyset; the header's `count`/`sum` is what still scans.
- `GET /api/books?q=…`: **107 ms → ~6 ms** at 3,300 books once the needle is answered by
  `book_search` instead of a `fold()`-per-row scan — and the needle in this table is the worst
  case, because every title matches it (ADR-0046 measures the index itself).
- `POST /api/auth/login`: **130 ms**, mostly scrypt (N=2¹⁵, 32 MiB). Fine for one owner; a burst of
  nine logins a second is a full core.
- `GET` detail/cover/file, `PUT` progress, `POST` annotation: **0.45–0.65 ms** each.
- Uploads stream: a single 180 MB EPUB was accepted in 6 s at 128 MB / 0.25 core with the heap
  flat; three 30 MB uploads at once peaked the cgroup at its 128 MB ceiling in page cache and
  survived, because the bytes never sit in the heap.
- gzip: **0.60 ms** for a 16 KB shelf page (16 KiB → 1.1 KiB) and 6,950 → 3,080 req/s for the 2 KB
  shell, measured with `node:http` keep-alive on the same workstation (2026-12-02). Compression used
  to live in a container with its own CPU budget; it now costs the core the API runs on, which is why
  the type table is narrow and a book is never in it.

The static path on its own, same machine and date, against the built bundle — a shape, not a
ceiling: **6,950 req/s** for the 2 KB shell at twenty keep-alive connections, **4,680 req/s** for the
72 KB app bundle, **1,000 req/s** for the 802 KB `pdf.mjs`; gzipped, **3,080 / 1,740 / 172 req/s**,
with the bytes going 2,002 → 911, 71,722 → 24,055 and 802,160 → 164,704.

Three traps worth writing down. The MIME table is the server's own now, and the vendored engine is
ES modules ending in `.mjs`: served as `application/octet-stream` the browser refuses them and every
book answers "the book could not be opened" while the network looks healthy — and the smoke suite
runs against Vite, which does know `.mjs`, so it cannot catch this. `mime` (behind
`@fastify/static`) does map `.mjs` to JavaScript, `server/site.test.ts` pins the header, and
`scripts/docker-smoke.sh` (run by CI against the built image) asserts it over HTTP. The second: the
image runs a bundle, so a dependency imported only at runtime by a package the bundle keeps
external is a boot error, not a build error — which is why that same smoke starts the container and
signs in rather than only building it. The third: `compress` attaches itself per route when it
boots, so a route declared on the instance before it is never compressed — the API's own routes boot
as a plugin for that reason, and the shelf page is 1.1 KiB instead of 16 KiB on the wire.

Two invariants the old proxy used to hold are now code, because they are easy to lose: a book's
`Range` is never re-encoded (the file route sets `config: { compress: false }`, and no book type is in
the compression table), and no static file advertises a range at all (`acceptRanges: false`) — a
`206` whose body `compress` re-encoded would carry a `Content-Range` counted in uncoded octets.

## Releasing

One tag ships both families: the desktop installers and the Android APK and AAB land in the same
GitHub Release, with one `SHA256SUMS` over all of them.

### Desktop installers

Releasing is a tag, once the version is on `main`: bump `version` in `package.json` by PR, merge,
then

```bash
git tag vX.Y.Z
git push origin vX.Y.Z
```

`.github/workflows/release.yml` refuses a tag that disagrees with `package.json`, runs
`desktop:check` on each of three OS runners, packages with that OS's `desktop:build` script
(`desktop:build`, `desktop:build:mac`, `desktop:build:win`), builds the signed Android APK and
AAB in its own `android` job, and a publish job that needs `[package, android]` writes one
`SHA256SUMS` over every installer and the Android artifacts and creates the GitHub Release with
the `.deb`, the AppImage, the `.dmg`, the `.exe`, the `.apk`, the `.aab` and the sums attached;
re-running it replaces the assets instead of duplicating the release. A pull-request build never
packages — only the tag ships (ADR-0054, ADR-0056, ADR-0067; Android details under
[Android APK and AAB](#android-apk-and-aab)). The installers are unsigned: macOS asks its usual
unknown-developer question on first open and Windows SmartScreen warns about an unknown
publisher, until the owner signs them with real certificates (ADR-0056).

### Android APK and AAB

Releasing is the same `vX.Y.Z` tag as the desktop installers. `release.yml`'s `android` job
(JDK 17, the runner's preinstalled Android SDK, `npm ci` at the root and in `mobile/`, then
`npm run android:release`) builds the signed APK and AAB; `publish` now needs `[package, android]`
and adds both to `SHA256SUMS` and the GitHub Release. The artifacts are
`Library-<version>-android.apk` (universal, ~117 MiB) and `Library-<version>-android.aab`
(~77 MiB), with `versionName` from the root `package.json` and `versionCode` derived from it.

The keystore never enters the repo. It arrives as the CI secrets
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and
`ANDROID_KEY_PASSWORD` (alias `abookado`), is decoded only into the runner's temp dir by
`scripts/android/release.mjs`, and signs through `scripts/android/sign.mjs`. The keystore itself
lives outside the repo (`~/.config/abookado`) with a local backup: **back it up** — if it is lost,
an installed APK cannot be updated, because no other key can sign its successor.

One release-only trap: R8 strips the Readium classes the native reader instantiates by
reflection, and the release APK then crashes on entering the reader (`NoSuchMethodException` in
`ReaderViewModel(Publication, Locator)`) while debug never reproduces it. `mobile/app.json` carries
the keeps — `-keep class com.reactnativereadium.** { *; }` and `-keep class org.readium.** { *; }` —
and they stay until a signed release build proves the reader opens without them (ADR-0067).

### Channel builds

A build for the phone that is not a release: `gh workflow run nightly.yml --ref <branch>` (the
workflow must be on `main` first, and the ref carries its own copy). It signs with the release key
through the same `npm run android:release` recipe, so it installs over the current app and keeps
its data, and it uploads `library-android-channel-<sha7>` for 14 days instead of publishing.
`versionCode` stays the one `package.json` derives: a run number would outrank the next real
release, and Android would refuse it as a downgrade (ADR-0094).
