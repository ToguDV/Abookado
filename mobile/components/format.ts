/**
 * Formatting the screens share: bytes, dates and a percentage.
 *
 * They are pure functions with no React and no colour, so a book row can print
 * the same numbers the web client does without a second implementation of the
 * arithmetic.
 */

/** `1.4 MB`, `820 KB`, `912 B` — decimal units, like the sheet. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B'
  if (bytes < 1000) return `${Math.round(bytes)} B`

  const units = ['KB', 'MB', 'GB']
  let value = bytes / 1000
  let unit = 0

  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit += 1
  }

  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}

/** `12 Mar 2025`, in the phone's own locale. */
export function formatDate(milliseconds: number): string {
  const date = new Date(milliseconds)
  if (Number.isNaN(date.getTime())) return 'Unknown'

  return date.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

/** A 0–1 fraction as the whole percent a reader expects: `42%`. */
export function formatPercent(fraction: number): string {
  const clamped = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0
  return `${Math.round(clamped * 100)}%`
}

/** `1 book`, `2 books`: a count next to a noun always agrees. */
export function formatCount(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`
}
