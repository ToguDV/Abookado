import { createLogger, defineConfig, loadEnv, type Connect, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

/* `fileURLToPath`, not `.pathname` (which keeps a leading slash on Windows
   drive paths and sends Vite looking relative to the cwd) — see
   `vite.desktop.config.ts` */
const root = fileURLToPath(new URL('.', import.meta.url))

/* the API is a separate process; point it elsewhere with API_URL */
const apiTarget = process.env.API_URL ?? 'http://127.0.0.1:8787'

type WithMiddlewares = { middlewares: Connect.Server }

/**
 * The API behind Vite's `/api`.
 *
 * The proxy is up in ~150 ms and the API takes a second or two (`tsx` compiles
 * the server, SQLite migrates), so the first requests of a dev loop can arrive
 * before anything is listening on 8787. Vite's default answer to that is to
 * print `ECONNREFUSED` with a stack, as though the proxy were broken — it is
 * not, the other end simply does not exist yet.
 *
 * So a refused connection is answered instead: `502` with `{ error:
 * 'api_not_up' }`, said once per outage and then silently, because the caller
 * that asked is already retrying (the desktop loop's readiness check, the
 * client's own fetch). Anything else is a real proxy fault and keeps one line —
 * the message, not the stack, which is all a terminal needs to point at the
 * address.
 */
/**
 * Vite's logger, minus the line `apiProxy` already wrote.
 *
 * `http-proxy` emits `error`, and Vite both answers and logs it — so the refused
 * connection above arrives twice: once as our one-liner, once as
 * `GET /api/health proxy error` with the stack attached. The filter drops the
 * second copy and nothing else: every other message, the proxy's included,
 * reaches the terminal untouched, and a non-refused fault is still reported by
 * `apiProxy` in one line.
 */
function quietProxyLogger() {
  const logger = createLogger()
  const report = logger.error.bind(logger)

  logger.error = (message, options) => {
    if (String(message).includes('proxy error')) return
    report(message, options)
  }

  return logger
}

function apiProxy() {
  let warned = false

  return {
    target: apiTarget,
    configure: (proxy: { on: (event: string, handler: (...args: never[]) => void) => void }) => {
      proxy.on('error', (error: NodeJS.ErrnoException, _request: unknown, response: unknown) => {
        const refused =
          error?.code === 'ECONNREFUSED' ||
          error?.code === 'ECONNRESET' ||
          error?.code === 'ECONNABORTED'

        if (!warned) {
          warned = true
          console.warn(
            refused
              ? `[vite] /api has no server at ${apiTarget} yet — answering 502 until it listens`
              : `[vite] /api proxy error: ${error?.message ?? String(error)}`,
          )
        }

        /* a socket the proxy was already writing to cannot be answered: the
           head is out, and writing one more would throw inside Vite */
        const target = response as { writableEnded?: boolean; headersSent?: boolean }
        if (target?.writableEnded || target?.headersSent) return

        const reply = response as {
          writeHead: (status: number, headers: Record<string, string>) => void
          end: (body: string) => void
        }
        reply.writeHead(502, { 'content-type': 'application/json; charset=utf-8' })
        reply.end(JSON.stringify({ error: refused ? 'api_not_up' : 'proxy_error' }))
      })

      /* a served request means the API is back: the next outage is worth saying */
      proxy.on('proxyRes', () => {
        warned = false
      })
    },
  }
}

/**
 * `/components` (no trailing slash) would fall through to the app's `index.html`, so it is
 * rewritten to the sheet's directory before the static and history fallbacks run.
 */
function componentsRoute(): Plugin {
  const rewrite = (server: WithMiddlewares) => {
    const handler: Connect.NextHandleFunction = (request, _response, next) => {
      const url = request.url
      if (url === '/components' || url?.startsWith('/components?') || url?.startsWith('/components#')) {
        request.url = `/components/${url.slice('/components'.length)}`
      }
      next()
    }
    server.middlewares.use(handler)
  }

  return {
    name: 'components-route',
    configureServer: rewrite,
    configurePreviewServer: rewrite,
  }
}

/**
 * Fills the sign-in form in a development server.
 *
 * `DEV_LOGIN=user:password` in `.env` becomes a small inline script, and
 * `app/lib/session.tsx` signs in with it when the API answers `401` — so
 * `npm run dev` and `npm run desktop:dev` open the shelf instead of the door.
 *
 * Three gates, because this is a password: `apply: 'serve'` means a build never
 * runs the plugin, the client half only exists in a dev bundle
 * (`import.meta.env.DEV`), and nothing is injected when the variable is empty
 * or absent — which is what the smoke suite pins, because proving the login
 * screen is part of what it is for (ADR-0030).
 */
function devLogin(raw: string | undefined): Plugin {
  const value = raw?.trim()
  if (!value) return { name: 'dev-login' }

  const separator = value.indexOf(':')
  if (separator <= 0 || separator === value.length - 1) {
    throw new Error('DEV_LOGIN must be "user:password"')
  }
  const credential = {
    username: value.slice(0, separator),
    password: value.slice(separator + 1),
  }
  /* `<` is escaped so a password cannot close the tag it is written inside */
  const script = `window.__devLogin=${JSON.stringify(credential).replace(/</g, '\\u003c')}`

  return {
    name: 'dev-login',
    apply: 'serve',
    transformIndexHtml: () => [{ tag: 'script', children: script, injectTo: 'head-prepend' }],
  }
}

export default defineConfig(({ mode }) => ({
  /* `''` loads every key, `VITE_`-prefixed or not: the credential must not be
     part of the client's build-time environment, only of the served HTML */
  customLogger: quietProxyLogger(),
  plugins: [react(), componentsRoute(), devLogin(loadEnv(mode, root, '').DEV_LOGIN)],
  server: {
    /* the smoke suite writes traces and screenshots under .tmp/smoke while Vite
       is watching: an artifact landing there must not reload the page mid-test */
    watch: { ignored: ['**/.tmp/**'] },
    proxy: {
      '/api': apiProxy(),
    },
  },
  /* `vite preview` serves the production bundle; keep the API proxy identical */
  preview: {
    proxy: {
      '/api': apiProxy(),
    },
  },
  build: {
    rollupOptions: {
      input: {
        app: fileURLToPath(new URL('./index.html', import.meta.url)),
        sheet: fileURLToPath(new URL('./components/index.html', import.meta.url)),
      },
    },
  },
}))
