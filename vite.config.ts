import { defineConfig, loadEnv, type Connect, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const root = new URL('.', import.meta.url).pathname

/* the API is a separate process; point it elsewhere with API_URL */
const apiTarget = process.env.API_URL ?? 'http://127.0.0.1:8787'

type WithMiddlewares = { middlewares: Connect.Server }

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
  plugins: [react(), componentsRoute(), devLogin(loadEnv(mode, root, '').DEV_LOGIN)],
  server: {
    /* the smoke suite writes traces and screenshots under .tmp/smoke while Vite
       is watching: an artifact landing there must not reload the page mid-test */
    watch: { ignored: ['**/.tmp/**'] },
    proxy: {
      '/api': { target: apiTarget },
    },
  },
  /* `vite preview` serves the production bundle; keep the API proxy identical */
  preview: {
    proxy: {
      '/api': { target: apiTarget },
    },
  },
  build: {
    rollupOptions: {
      input: {
        app: new URL('./index.html', import.meta.url).pathname,
        sheet: new URL('./components/index.html', import.meta.url).pathname,
      },
    },
  },
}))
