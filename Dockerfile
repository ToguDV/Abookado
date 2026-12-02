# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# The library is two processes on purpose: Fastify speaks `/api` only (it never
# served the sheet or the app), and a static server answers the built SPAs.
# This image follows that split with separate targets, so the API image carries
# no web bundle and the web image carries no database driver.
#
#   docker compose up -d --build     # both, see docker-compose.yml
#   docker build --target api -t library-api .
#   docker build --target web -t library-web .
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
# outside Docker, so it stays in `dependencies` — the API stage drops it below,
# because the image runs the bundle.
FROM deps AS prod-deps
RUN npm prune --omit=dev && npm cache clean --force

# One package.json serves both runtimes, so `npm prune` keeps the browser's
# dependencies: React, its DOM and the icon set are 63 MB the API never imports,
# and tsx/esbuild are the build's. Dropping them here — rather than after the
# copy below — keeps them out of the layer the API image carries.
RUN rm -rf node_modules/react node_modules/react-dom node_modules/lucide-react \
           node_modules/tsx node_modules/esbuild node_modules/@esbuild

# `npm run build` is the project's own gate: tokens, three typechecks, vite.
# `build:server` bundles `server/` + `shared/` into `build/server/`, keeping npm
# packages external: the bundle is a few hundred KB, not a copy of the tree.
FROM deps AS build
COPY . .
RUN npm run build && npm run build:server

# ---------------------------------------------------------------------------
# API: Node runs the esbuild bundle. No TypeScript loader at runtime, no source
# maps to parse at boot, and nothing from `src/`, `app/` or `dist/` in the image.
# ---------------------------------------------------------------------------
FROM node:22-alpine AS api
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    DATA_DIR=/data \
    DATABASE_PATH=/data/library.db
WORKDIR /app

COPY package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
# `build/server/index.js` lands where `server/index.ts` was, so `config.ts` still
# resolves the project root one level up (/app) for `.env` and the default paths.
COPY --from=build /app/build/server ./server


# The database and the content-addressed files live on a volume; the process
# user must own it before the first boot creates `books/`, `covers/` and `tmp/`.
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME ["/data"]

EXPOSE 8787
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# One process, no wrapper between PID 1 and the SIGTERM handler that closes
# Fastify and the database.
CMD ["node", "server/index.js"]

# ---------------------------------------------------------------------------
# Web: nginx serves `dist/` (the app at `/`, the sheet at `/components`) and
# proxies `/api` to the API container. Unprivileged image: listens on 8080.
# ---------------------------------------------------------------------------
FROM nginxinc/nginx-unprivileged:alpine AS web
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
