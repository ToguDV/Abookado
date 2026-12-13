import type { Db } from '../db.ts'

/**
 * The address the login throttle counts.
 *
 * A client writes `X-Forwarded-For` itself and a proxy appends to it, so the
 * leftmost entry — what Fastify's `request.ip` is under `trustProxy: true` — is
 * a value the attacker chooses: rotating it would buy a fresh budget per guess,
 * and every guess is one scrypt call on a one-core box. The rightmost entry is
 * the one a proxy appended: the peer it saw. Both documented deployments put
 * exactly one proxy in front of the API (nginx or NPM Proxy Manager talking to
 * the container, a host proxy talking to `127.0.0.1:8787`), so the rightmost
 * entry is that peer.
 *
 * With `trustProxy: false` there is no proxy whose word to take, so the socket
 * address is the key and the header is ignored entirely.
 */
export function clientAddress(
  request: { ip: string; headers: Record<string, string | string[] | undefined> },
  trustProxy: boolean,
): string {
  if (!trustProxy) return request.ip

  const raw = request.headers['x-forwarded-for']
  const header = Array.isArray(raw) ? raw.join(',') : raw
  if (!header) return request.ip

  const entries = header
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
  const last = entries[entries.length - 1]
  if (last === undefined) return request.ip

  /* an IPv6 address with its port: `[2001:db8::1]` or `[2001:db8::1]:443` */
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(last)
  if (bracketed) return bracketed[1]

  /* a bare IPv4 with a port, `203.0.113.9:443`; an unbracketed IPv6 has more
     than one colon and no port, so this pattern cannot swallow one */
  const withPort = /^([^:]+):\d+$/.exec(last)
  return withPort ? withPort[1] : last
}

/**
 * Rows the table may hold before a sweep drops the failures closest to expiry.
 * The in-memory `Map` this table replaced pruned itself above a thousand keys,
 * and a distributed burst writes one row per address on an unauthenticated
 * path, so the cap is not decoration: without it the table grows with the
 * attack inside a single window.
 */
const DEFAULT_MAX_ROWS = 1000

/** What the route may do with this attempt, and what to say when it may not. */
export type Admission = { admitted: true } | { admitted: false; retryAfter: number }

/**
 * Login throttling, in the database so ten failures per address survive a
 * restart (ADR-0041). One row per key, swept by `reset_at`, so the table holds
 * at most the addresses that failed inside the window that is still open.
 *
 * A spent budget does not lock the door (ADR-0048): the key is admitted again
 * every `probeMs`, so the one owner can always sign in, and an attacker buys
 * the same total number of guesses at a rate the box can afford — a probe is
 * one scrypt call, the most expensive thing this server does.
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
   * How long a spent budget waits before it lets one attempt through. The
   * window's budget spread over the window: ten failures in fifteen minutes
   * becomes a probe every ninety seconds, which still makes a brute force on
   * one core pointless and keeps the owner's worst case under two minutes.
   */
  private get probeMs(): number {
    return Math.max(1000, Math.floor(this.options.windowMs / this.options.limit))
  }

  /**
   * May this attempt reach the password check? This is the read path every
   * attempt goes through, so it is also where a closed window is swept: a row
   * left behind by a burst nobody continues does not wait for the next failure.
   */
  admit(key: string): Admission {
    const now = this.now()
    this.sweepIfDue(now)

    const entry = this.read(key)
    if (!entry) return { admitted: true }

    if (entry.resetAt <= now) {
      this.reset(key)
      return { admitted: true }
    }
    if (entry.count < this.options.limit) return { admitted: true }

    /* the budget is spent: one probe per `probeMs`, so the door is never shut
       for the whole window — and never open for a burst of guesses either */
    if (entry.probeAt !== null && now < entry.probeAt) {
      return { admitted: false, retryAfter: Math.max(1, Math.ceil((entry.probeAt - now) / 1000)) }
    }

    return { admitted: true }
  }

  /** One statement, always: the failure path adds no second write. */
  fail(key: string): void {
    const now = this.now()
    /* start a window, extend a live one, or restart a stale one; the count
       stops at the limit so a probe cannot inflate it, and `probe_at` is when
       the next one is due */
    this.db
      .prepare(
        `insert into login_failure (key, count, reset_at, probe_at)
         values (@key, 1, @resetAt, @probeAt)
         on conflict(key) do update set
           count    = case when reset_at <= @now then 1 else min(count + 1, @limit) end,
           reset_at = case when reset_at <= @now then @resetAt else reset_at end,
           probe_at = @probeAt`,
      )
      .run({
        key,
        now,
        resetAt: now + this.options.windowMs,
        probeAt: now + this.probeMs,
        limit: this.options.limit,
      })

    this.sinceSweep += 1
  }

  reset(key: string): void {
    this.db.prepare('delete from login_failure where key = ?').run(key)
  }

  private read(key: string): { count: number; resetAt: number; probeAt: number | null } | null {
    const row = this.db
      .prepare('select count, reset_at, probe_at from login_failure where key = ?')
      .get(key) as { count: number; reset_at: number; probe_at: number | null } | undefined

    return row ? { count: row.count, resetAt: row.reset_at, probeAt: row.probe_at } : null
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
