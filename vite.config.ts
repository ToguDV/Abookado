import { defineConfig, type Connect, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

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

export default defineConfig({
  plugins: [react(), componentsRoute()],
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
})
