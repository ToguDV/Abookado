import fastifyStatic from '@fastify/static'
import type { FastifyInstance } from 'fastify'
import type { Config } from './config.ts'

/**
 * The cache policy for one request path, in one table.
 *
 * The API is private and never stored. Vite fingerprints everything under
 * `assets/`, so those bytes can never change under one name and a year is
 * honest. The vendored engine is pinned by commit — a day keeps a re-vendored
 * image from serving stale modules. Everything else revalidates: the worker is
 * how a new deploy reaches a device, and a shell names the hashed assets it
 * needs.
 */
export function cacheControlFor(url: string): string {
  const path = url.split('?')[0]

  if (path === '/api' || path.startsWith('/api/')) return 'no-store'
  if (path.startsWith('/assets/')) return 'public, max-age=31536000, immutable'
  if (path.startsWith('/vendor/')) return 'public, max-age=86400'
  return 'no-cache'
}

/**
 * The built client (`dist/`): the app at `/`, the sheet at `/components` — the
 * plugin answers the slash-less form with a 301 — and every asset either names.
 *
 * Two answers are deliberate. A missing file stays the API's JSON 404, never
 * the shell: a typo in an asset path answering 200 with HTML is a script the
 * browser tries to parse as JavaScript, and the reader fails on a file the
 * network says is fine. And an unknown path is a 404 too, because the app has
 * no client-side routes to fall back to.
 *
 * The content types come from `mime`, which knows `.mjs` — the extension the
 * vendored engine ships and the one nginx's table silently dropped (ADR-0049).
 */
export function registerSite(app: FastifyInstance, config: Config): void {
  app.register(fastifyStatic, {
    root: config.webRoot,
    index: ['index.html'],
    redirect: true,
    /* the plugin would stamp `public, max-age=0` on every file; the policy comes
       from `cacheControlFor` instead, applied by the instance's `onSend` hook */
    cacheControl: false,
    /* no static file is worth a `Range`, and `send` would advertise one: a client
       that asked for bytes got a `206` whose body `compress` had re-encoded, with
       a `Content-Range` counted in uncoded octets. Nothing here resumes a
       download; the reader's ranges are the book file's own route (ADR-0049). */
    acceptRanges: false,
    /* a dotfile in a future build is a mistake, not a page */
    dotfiles: 'deny',
  })
}
