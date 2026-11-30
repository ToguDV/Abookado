/**
 * Everything the smoke suite needs to know about its own server. One place,
 * because the Playwright config, the seeder and the specs must agree on the
 * port, the credential and — above all — the directory that gets wiped.
 *
 * The library the suite reads from is a throwaway under `.tmp/smoke`, never
 * `data/`: the seed deletes its own directory before it writes.
 */
export const smoke = {
  user: 'smoke',
  /* long enough for the server, which refuses anything under ten characters */
  password: 'smoke-reader-password',
  apiPort: Number(process.env.SMOKE_API_PORT ?? 8788),
  webPort: Number(process.env.SMOKE_WEB_PORT ?? 5174),
  dataDir: '.tmp/smoke',
  databasePath: '.tmp/smoke/library.db',
} as const

export const apiOrigin = `http://127.0.0.1:${smoke.apiPort}`
export const webOrigin = `http://127.0.0.1:${smoke.webPort}`
