import { defineConfig, devices } from '@playwright/test'
import { apiOrigin, smoke, webOrigin } from './e2e/env'

/**
 * The smoke suite drives the real client against the real API: no mocks, no
 * stub engine. It is the only check that the app opens at all.
 *
 * Two servers, both started for the run and never reused. A busy port is a
 * loud failure on purpose — reusing a developer's `npm run dev` would point the
 * suite at the wrong database and the wrong API.
 */
export default defineConfig({
  testDir: './e2e',
  /* the seed, the env and the specs share one throwaway library */
  outputDir: `${smoke.dataDir}/results`,
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: {
    baseURL: webOrigin,
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'chromium',
      /* Headless is stated, not inherited: Playwright defaults to it, and an
         inherited default is one `--headed` habit away from putting a browser
         window on the developer's screen mid-work. `PW_HEADED=1` is the
         deliberate opt-out for watching a failure; nothing runs headed
         without being asked. */
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { headless: process.env.PW_HEADED !== '1' },
      },
    },
  ],
  webServer: [
    {
      /* the seed is part of the command: the API never boots over stale books */
      command: 'npm run smoke:seed && npm run start',
      url: `${apiOrigin}/api/health`,
      env: {
        HOST: '127.0.0.1',
        PORT: String(smoke.apiPort),
        DATABASE_PATH: smoke.databasePath,
        DATA_DIR: smoke.dataDir,
        COOKIE_SECURE: 'false',
        LOG_LEVEL: 'warn',
      },
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      /* `--host 127.0.0.1` is not decoration: without it Vite binds `localhost`,
         which resolves to `::1` first on some runners while the health probe
         asks `127.0.0.1` — and then a 60 s timeout says only "webServer". */
      command: `npm run dev:web -- --port ${smoke.webPort} --strictPort --host 127.0.0.1`,
      url: webOrigin,
      /* the worker is what the offline spec needs, and `npm run dev` never
         registers it: Vite's module graph must not be served from a cache */
      /* `DEV_LOGIN: ''` on purpose: a developer's `.env` may carry a dev
         credential that signs the app in automatically, and this suite signs in
         by hand — the login screen is part of what it proves */
      env: { API_URL: apiOrigin, VITE_ENABLE_SW: '1', DEV_LOGIN: '' },
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
})
