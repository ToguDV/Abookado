/*
 * `app://` — the shell's own document, and the only one read from this disk.
 *
 * The setup screen is not a `file://` page, on purpose. A `file:` URL is an
 * origin with no policy: it can read the rest of the filesystem's documents,
 * and Chromium treats every file as its own origin for no better reason than
 * history. A privileged scheme gives the screen a real origin with a real
 * response, which is where its Content-Security-Policy comes from (a header,
 * not a `<meta>` tag a page could talk around) and where a traversal attempt
 * meets `assets.ts` instead of `open(2)`.
 *
 * Nothing on this scheme is remote. It exists before there is a server, and its
 * whole job is to be the window in which the owner types one.
 */
import { app, protocol } from 'electron'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assetFor } from './assets.ts'

export const APP_SCHEME = 'app'
export const APP_HOST = 'library'

/**
 * What the setup window loads. The index by name rather than `/`, because a
 * standard scheme resolves `/` to a directory and there is no directory
 * listing here — one document, named once, in both places.
 */
export const SETUP_URL = `${APP_SCHEME}://${APP_HOST}/index.html`

/** The build of the screen, as a directory: `vite.desktop.config.ts`'s output. */
const DIST_ROOT = 'dist-desktop'

/**
 * The first-run screen fetches nothing — no fonts, no telemetry, no icons from
 * anywhere — so the policy can be `default-src 'none'` and stay true. `'self'`
 * is the scheme's own origin, script and style are files from that build, and
 * `data:` is allowed for images because a theme preview could be a small inline
 * one. `base-uri`, `form-action` and `frame-ancestors` are shut because a
 * document that is a door needs no base tag, no form post and no frame.
 */
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

/*
 * At module load, because `registerSchemesAsPrivileged` is one of the few calls
 * Electron only accepts before the app is ready: it has to exist in the browser
 * process's scheme registry before any renderer is created, and `main.ts`
 * imports this file at the top for exactly that reason.
 *
 * - `standard`: the URL parses like http — host, path, percent-encoding — which
 *   is what makes `new URL('app://library/index.html')` mean anything.
 * - `secure`: a secure context, so the screen gets the platform APIs a page
 *   loaded over https would (it needs none today, and a screen that silently
 *   degrades is worse than one that fails).
 * - `supportFetchAPI` and `stream`: the handler answers a `Response`, and a
 *   body is read as a stream like any other.
 * - `corsEnabled: false`: nothing is served over this scheme to be read by
 *   another origin. It is one document talking to one bridge, and no server
 *   anywhere may read it.
 */
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: false,
    },
  },
])

/**
 * Installs the handler. After `app.whenReady()`, before the window that loads
 * it — `protocol.handle` throws outside that window of time.
 *
 * The root is `app.getAppPath()` in both shapes this app runs in: electron-
 * builder packs `dist-desktop/` *inside* the asar, so a packaged app resolves
 * it to `…/app.asar/dist-desktop`, and a dev run's app path is the repository
 * root, where the same build sits. One expression, no `isPackaged` branch to
 * keep in step with the builder's `files` list.
 */
export function installAppProtocol(): void {
  const root = join(app.getAppPath(), DIST_ROOT)

  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url)
    /* one host, because a second one would be a second root */
    if (url.host !== APP_HOST) return notFound()

    const asset = assetFor(root, url.pathname)
    if (asset === null) return notFound()

    let body: Buffer
    try {
      body = await readFile(asset.file)
    } catch {
      /* the table named a file the build did not emit: a broken install is
         reported as a missing document, not as an empty page that runs */
      return notFound()
    }

    return new Response(new Uint8Array(body), {
      status: 200,
      headers: {
        'content-type': asset.type,
        'content-security-policy': CSP,
        /* the type above is a decision, so the renderer may not second-guess
           it from the bytes; asked to sniff, Chromium will */
        'x-content-type-options': 'nosniff',
      },
    })
  })
}

/** The answer to anything the table refuses, and to a path that is not a file. */
function notFound(): Response {
  return new Response('Not found', {
    status: 404,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'x-content-type-options': 'nosniff',
    },
  })
}
