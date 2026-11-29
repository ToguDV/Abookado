/**
 * In-memory login throttling. One process, one owner: a Map is enough and a
 * persistent store would be more moving parts than the threat justifies.
 * State resets on restart, which only relaxes the limit, never locks out.
 */
export class LoginThrottle {
  private failures = new Map<string, { count: number; resetAt: number }>()

  constructor(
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
    const entry = this.failures.get(key)
    if (!entry) return 0

    const now = this.now()
    if (entry.resetAt <= now) {
      this.failures.delete(key)
      return 0
    }
    if (entry.count < this.options.limit) return 0

    return Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
  }

  fail(key: string): void {
    const now = this.now()
    const entry = this.failures.get(key)

    if (!entry || entry.resetAt <= now) {
      this.failures.set(key, { count: 1, resetAt: now + this.options.windowMs })
    } else {
      entry.count += 1
    }

    if (this.failures.size > 1000) this.prune(now)
  }

  reset(key: string): void {
    this.failures.delete(key)
  }

  private prune(now: number): void {
    for (const [key, entry] of this.failures) {
      if (entry.resetAt <= now) this.failures.delete(key)
    }
  }
}
