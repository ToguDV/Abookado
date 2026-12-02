# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# One process, one container: Fastify answers `/api` and serves the built
# client at `/` and `/components` from the same Node process. There is no nginx
# in here on purpose — the reverse proxy (TLS, domain, HTTP/2) belongs to
# whoever runs the box, and pointing a second one at this one buys nothing
# (ADR-0049).
#
#   docker compose up -d --build     # see docker-compose.yml
#   docker build -t library-api .
# ---------------------------------------------------------------------------

# `npm ci` runs `node-gyp rebuild` for better-sqlite3 because the package
# carries a binding.gyp, even though 13.x also ships prebuilt binaries. Teaching
# the build stage a C++ toolchain keeps the install a plain `npm ci` instead of
# papering over it with `--ignore-scripts`, which would silently skip the
# install step of anything added later. The toolchain stays in this stage.
FROM node:22-alpine AS deps
RUN apk add --no-cache python3 make g++
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# The runtime tree: same lock, dev packages removed. `npm start` still uses tsx
# outside Docker, so it stays in `dependencies` — the runtime stage drops it
# below, because the image runs the bundle.
FROM deps AS prod-deps
RUN npm prune --omit=dev && npm cache clean --force

# One package.json serves both runtimes, so `npm prune` keeps the browser's
# dependencies: React, its DOM and the icon set are 63 MB the server never
# imports — it serves the files Vite built, not the components. tsx/esbuild are
# the build's. Dropping them here — rather than after the copy below — keeps
# them out of the layer the image carries.
RUN rm -rf node_modules/react node_modules/react-dom node_modules/lucide-react \
           node_modules/tsx node_modules/esbuild node_modules/@esbuild

# `npm run build` is the project's own gate: tokens, three typechecks, vite.
# `build:server` bundles `server/` + `shared/` into `build/server/`, keeping npm
# packages external: the bundle is a few hundred KB, not a copy of the tree.
FROM deps AS build
COPY . .
RUN npm run build && npm run build:server

# ---------------------------------------------------------------------------
# Runtime: Node runs the esbuild bundle and serves `dist/`. No TypeScript
# loader, no source maps to parse at boot, and nothing from `src/` or `app/`
# in the image.
# ---------------------------------------------------------------------------
FROM node:22-alpine AS api
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    DATA_DIR=/data \
    DATABASE_PATH=/data/library.db \
    WEB_ROOT=/app/dist
WORKDIR /app

COPY package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
# `build/server/index.js` lands where `server/index.ts` was, so `config.ts` still
# resolves the project root one level up (/app) for `.env` and the default paths.
COPY --from=build /app/build/server ./server
# The client: the app shell at `/`, the sheet at `/components`, the vendored
# engine, `sw.js` and the icons. Owned by the process user, like the code.
COPY --chown=node:node --from=build /app/dist ./dist

# The database and the content-addressed files live on a volume; the process
# user must own it before the first boot creates `books/`, `covers/` and `tmp/`.
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME ["/data"]

EXPOSE 8787
# Both surfaces: a healthy API with no client is a container that answers 502s for
# the app (the boot refuses that in production, this catches a `dist/` that is
# unreadable instead).
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "const b='http://127.0.0.1:'+(process.env.PORT||8787);Promise.all([fetch(b+'/api/health'),fetch(b+'/')]).then(r=>process.exit(r.every(x=>x.ok)?0:1)).catch(()=>process.exit(1))"

# One process, no wrapper between PID 1 and the SIGTERM handler that closes
# Fastify and the database.
CMD ["node", "server/index.js"]
