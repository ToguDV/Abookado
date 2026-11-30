import type { Db } from '../db.ts'

/**
 * Rows the table may hold before a sweep drops the failures closest to expiry.
 * The in-memory `Map` this table replaced pruned itself above a thousand keys,
 * and a distributed burst writes one row per address on an unauthenticated
 * path, so the cap is not decoration: without it the table grows with the
 * attack inside a single window.
 */
const DEFAULT_MAX_ROWS = 1000

/**
 * Login throttling, in the database so ten failures per address survive a
 * restart (ADR-0041). One row per key, swept by `reset_at`, so the table holds
 * at most the addresses that failed inside the window that is still open.
 *
 * The failure is still the safe one: this counts attempts, it never locks the
 * owner out, and a lost row only relaxes the limit.
 */
export class LoginThrottle {
  private lastSweep = 0
  private sinceSweep = 0
  private readonly maxRows: number

  constructor(
    private readonly db: Db,
    private readonly options: {
      limit: number
      windowMs: number
      now?: () => number
      /** Test seam: the cap is a module constant in production. */
      maxRows?: number
    },
  ) {
    this.maxRows = options.maxRows ?? DEFAULT_MAX_ROWS
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  /**
   * Seconds until the key may try again, or 0 when it may try now. This is the
   * read path every attempt goes through, so it is also where a closed window
   * is swept: a row left behind by a burst nobody continues does not wait for
   * the next failure to go.
   */
  retryAfter(key: string): number {
    const now = this.now()
    this.sweepIfDue(now)

    const entry = this.read(key)
    if (!entry) return 0

    if (entry.resetAt <= now) {
      this.reset(key)
      return 0
    }
    if (entry.count < this.options.limit) return 0

    return Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
  }

  /** One statement, always: the failure path adds no second write. */
  fail(key: string): void {
    const now = this.now()
    /* start a window, extend a live one, or restart a stale one */
    this.db
      .prepare(
        `insert into login_failure (key, count, reset_at) values (@key, 1, @resetAt)
         on conflict(key) do update set
           count    = case when reset_at <= @now then 1 else count + 1 end,
           reset_at = case when reset_at <= @now then @resetAt else reset_at end`,
      )
      .run({ key, now, resetAt: now + this.options.windowMs })

    this.sinceSweep += 1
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

  /**
   * At most one sweep per window, or one per `maxRows` failures, so the writes
   * stay off the failure path. The first sweep after a boot always happens,
   * because `lastSweep` starts at zero. Because the sweep rides the read path,
   * one cap's worth of writes can land before it fires, so the table peaks at
   * twice the cap and not at the size of the burst.
   */
  private sweepIfDue(now: number): void {
    const due = now - this.lastSweep >= this.options.windowMs || this.sinceSweep >= this.maxRows
    if (!due) return

    this.lastSweep = now
    this.sinceSweep = 0

    /* the index on `reset_at` makes this proportional to the rows it drops */
    this.db.prepare('delete from login_failure where reset_at <= ?').run(now)

    /* a burst that outpaces the window: drop the soonest to expire, which only
       relaxes those addresses' limits, until the table is back under the cap */
    this.db
      .prepare(
        `delete from login_failure
          where key in (select key from login_failure
                         order by reset_at asc
                         limit max(0, (select count(*) from login_failure) - ?))`,
      )
      .run(this.maxRows)
  }
}
