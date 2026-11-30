import type { Db } from '../db.ts'

/**
 * Login throttling, in the database so ten failures per address survive a
 * restart (ADR-0041). One row per key, pruned by `reset_at`, so the table is
 * bounded by the number of addresses that failed inside one window.
 *
 * The failure is still the safe one: this counts attempts, it never locks the
 * owner out, and a lost row only relaxes the limit.
 */
export class LoginThrottle {
  constructor(
    private readonly db: Db,
    private readonly options: {
      limit: number
      windowMs: number
      now?: () => number
    },
  ) {}

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  /** Seconds until the key may try again, or 0 when it may try now. */
  retryAfter(key: string): number {
    const entry = this.read(key)
    if (!entry) return 0

    const now = this.now()
    if (entry.resetAt <= now) {
      this.reset(key)
      return 0
    }
    if (entry.count < this.options.limit) return 0

    return Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
  }

  fail(key: string): void {
    const now = this.now()
    /* one statement: start a window, extend a live one, or restart a stale one */
    this.db
      .prepare(
        `insert into login_failure (key, count, reset_at) values (@key, 1, @resetAt)
         on conflict(key) do update set
           count    = case when reset_at <= @now then 1 else count + 1 end,
           reset_at = case when reset_at <= @now then @resetAt else reset_at end`,
      )
      .run({ key, now, resetAt: now + this.options.windowMs })

    this.prune(now)
  }

  reset(key: string): void {
    this.db.prepare('delete from login_failure where key = ?').run(key)
  }

  private read(key: string): { count: number; resetAt: number } | null {
    const row = this.db.prepare('select count, reset_at from login_failure where key = ?').get(key) as
      | { count: number; reset_at: number }
      | undefined

    return row ? { count: row.count, resetAt: row.reset_at } : null
  }

  /** Expired rows go on every failure: the table cannot outgrow its window. */
  private prune(now: number): void {
    this.db.prepare('delete from login_failure where reset_at <= ?').run(now)
  }
}
