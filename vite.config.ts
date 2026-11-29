import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/* the API is a separate process; point it elsewhere with API_URL */
const apiTarget = process.env.API_URL ?? 'http://127.0.0.1:8787'

export default defineConfig({
  plugins: [react()],
  server: {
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
        sheet: new URL('./index.html', import.meta.url).pathname,
        app: new URL('./app/index.html', import.meta.url).pathname,
      },
    },
  },
})
