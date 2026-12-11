import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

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
  /* `fileURLToPath`, not `new URL(...).pathname`: on Windows the pathname
     keeps its leading slash (`/D:/…`), and Vite resolves that against the
     cwd as if it were relative — the Windows release leg's first failure. */
  root: fileURLToPath(new URL('./desktop', import.meta.url)),
  base: './',
  plugins: [react()],
  build: {
    outDir: fileURLToPath(new URL('./dist-desktop', import.meta.url)),
    emptyOutDir: true,
  },
})
