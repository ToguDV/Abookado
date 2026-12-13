# ADR-0049 — One container serves both surfaces, and the proxy is the owner's

**Status** Accepted · 2026-12-02

**Context.** The compose shipped two services: `api` (Node, `/api` only) and `web` (unprivileged
nginx serving `dist/` at `/` and `/components`, with `/api` proxied to the API). That split was
honest about the shape of the app, but it made the project ship a reverse proxy, and a reverse
proxy is the one thing a box owner already has: TLS, the domain, HTTP/2 and the real client address
are terminated by whatever runs in front of the container — Nginx Proxy Manager in the maintainer's
own deployment. A second proxy in the compose bought nothing and cost something: an image to build
and pin, a service to keep in step with the API's port, and a hop that had to be configured
(`proxy_request_buffering off`, `X-Forwarded-For`, a 200 MB `client_max_body_size`, an explicit MIME
table where nginx's own had no `.mjs`).

**Decision.**

- **One image, one process, one port.** `dist/` is copied into the runtime stage and Fastify serves
  it: `/` and `/components` from `@fastify/static`, `/api` from the routes that already existed,
  gzip from `@fastify/compress`. Compose publishes `${LIBRARY_PORT}:8787` **on loopback** and nothing
  else; the owner points their proxy at it.
- **`WEB_ROOT` is a config value** (`/app/dist` in the image). `buildApp` mounts the client only when
  `<webRoot>/index.html` exists, so a checkout that never ran `npm run build` — and `npm run dev`,
  where Vite owns the client — answers `/api` only instead of starting with an empty site. In
  production the absence is a boot failure, not a warning: a container whose app 404s must not
  report `healthy`, and the healthcheck probes `/api/health` and `/` for the same reason.
- **The cache policy is one table** (`cacheControlFor` in `server/site.ts`): `no-store` for `/api/…`
  and for any error, `public, max-age=31536000, immutable` for `/assets/` (Vite fingerprints those
  names), a day for `/vendor/` (pinned by commit), `no-cache` for the two shells, the worker, the
  manifest and the icons. It is applied by the instance's `onSend` hook, and the static plugin's own
  `Cache-Control: public, max-age=0` is switched off (`cacheControl: false`) so the table wins.
- **A missing file is the API's JSON 404, never the shell.** nginx's `try_files $uri /index.html` is
  deliberately not reproduced: a typo in an asset path answering `200` with HTML is a script the
  browser tries to parse as JavaScript, and the reader then fails on a file the network calls
  healthy. An unknown path is a 404 for the same reason — the app has no client-side routes.
  `/components` without the slash still redirects (`301`), which is a real user path. Dotfiles are
  refused (`dotfiles: 'deny'`).
- **Compression is Node's, and bounded by type.** `@fastify/compress` gzips what pays for it — HTML,
  JS, CSS, JSON, SVG — with request decompression off because multipart uploads are the one thing
  that must not be touched. Two details the first cut got wrong and the tests now pin: the plugin
  attaches itself **per route when it boots**, so the API's routes boot as a plugin (declared
  directly, the shelf page went out as 16 KiB instead of 1.1 KiB), and its `threshold` only applies
  to a buffered payload — a streamed static file is always compressed, which is why the claim is
  "what pays", not "above 1 KiB".
- **A byte range is never re-encoded.** The book route declares `config: { compress: false }` and no
  book type is in the compression table, so a `Range` stays the ten bytes `Content-Range` names. And
  no static file advertises a range at all (`acceptRanges: false`): nothing here resumes a download,
  and a `206` whose body `compress` had re-encoded would carry a `Content-Range` counted in uncoded
  octets. nginx never compressed a `206`; the first cut did, which is how this was found.
- **The proxy is the only way in, and the compose says so.** `TRUST_PROXY=true` stays (a proxy is
  expected in front, and `X-Forwarded-For` is how the login throttle keys the address), so the
  published port is `127.0.0.1:${LIBRARY_PORT}:8787` and the project network has a stable name
  (`library`) for a proxy container to join. Published on every interface, anyone who reached the
  port could pick their own throttle key with a header — nginx's `$proxy_add_x_forwarded_for` had
  the same hole in kind, and there is no reason to keep it. `COOKIE_SECURE` is the owner's to set
  once their proxy speaks HTTPS; the README carries the Nginx Proxy Manager recipe, in both shapes
  (proxy in a container on the shared network, proxy on the host using loopback).

**Alternatives considered.**

- **Keep nginx as the static tier.** It is what the project had, and it works. It also means the
  compose ships a proxy beside the owner's proxy, two images to build and pin, and a second place
  where cache headers, MIME types and upload limits live.
- **Keep two containers, replace nginx with a Node static server.** Removes nginx, keeps the split —
  and keeps two upstreams for the owner's proxy to know about (`/` on one port, `/api` on another)
  for a separation only the container had. The split was never a load-bearing boundary: it was two
  processes because the API never served the app.
- **No static serving at all: publish only the API and let the proxy serve `dist/`.** The smallest
  image, and the owner's proxy becomes responsible for the MIME table — including the `.mjs` entry
  whose absence silently breaks every book (ADR-0015's patch, ADR-0021's engine). Moving that sharp
  edge out of the repository and into each deployment is how it comes back as a bug report.
- **Brotli instead of gzip.** Better ratio, more CPU on the one core the box has, and the client is
  a single person on the same LAN or a phone. gzip already takes the 72 KB app bundle to 24 KB.
- **Publishing the port on every interface and relying on the proxy to overwrite
  `X-Forwarded-For`.** It does not have to: NPM appends, and a direct client can send its own. An
  address that a client controls is not an identity, and this one is the login throttle's key.

**Consequences.**

- One image (326 MB) and one container: ~30 MB of its 512 MB ceiling at boot, 44 MB after a page
  load, 1.1 s from `docker start` to `Server listening`. `docker compose exec api
  node server/scripts/create-user.js` is unchanged; `docker/nginx.conf` is gone. Measured detail
  lives in `docs/ARCHITECTURE.md`; the numbers are not repeated here.
- gzip now costs the same core the API runs on — 0.60 ms for a 16 KB shelf page, and the static path
  roughly halves in requests per second when the client asks for it. One person reading a book is
  nowhere near that, and the alternative (a proxy tier with its own CPU budget) is the thing this
  ADR removes.
- The MIME table is `mime`'s (behind `@fastify/static`), which does map `.mjs` to
  `application/javascript`. Pinned twice: `server/site.test.ts` (unit) and `scripts/docker-smoke.sh`
  (over HTTP against the built image, which also checks the 404 that must not be the shell, the gzip
  encoding, and that a static `Range` is ignored while a book's range carries no encoding).
- The numbers in `docs/ARCHITECTURE.md` were measured through the retired nginx tier. They are
  labelled as such rather than deleted: the API's cost per request is unchanged, the per-second
  figures are a floor now.
- `perf/` lost its `web` memory and CPU arguments (`run-phase.sh` takes `<mem> <cpus>`), its scripts
  default to `:8787`, and its `ab` lines name the gzip variant so the figures above can be
  reproduced.
- **An existing deployment has to be upgraded on purpose.** `docker compose up` does not remove a
  service that vanished from the file: their `web` stays as an orphan holding 8080 and serving the
  old client, and a `.env` carrying `LIBRARY_PORT=8080` collides with it. The README says
  `docker compose down --remove-orphans`, repoint the proxy, and drop `WEB_MEMORY`/`WEB_CPUS`.
