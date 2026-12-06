import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * The desktop shell's own screen, built apart from the deployment's `dist/`.
 *
 * `dist/` is what the server serves and what the smoke suite drives (ADR-0049);
 * this bundle never reaches a server at all — the Electron shell loads it from
 * its own `app://library/` scheme and shows it only when there is no address
 * yet. Two builds, two purposes, no shared output directory to get wrong.
 *
 * `base: './'` because the page is loaded from the app's own protocol, where
 * an absolute `/assets/…` is a path on nothing.
 */
export default defineConfig({
  root: new URL('./desktop', import.meta.url).pathname,
  base: './',
  plugins: [react()],
  build: {
    outDir: new URL('./dist-desktop', import.meta.url).pathname,
    emptyOutDir: true,
  },
})
