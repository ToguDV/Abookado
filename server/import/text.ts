/** Text hygiene shared by every importer. Files are untrusted input. */

/** Slice without splitting a surrogate pair, so a capped string is still valid text. */
function capText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value
  const cut = value.slice(0, maxLength)
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut
}

export function cleanText(value: string | null | undefined, maxLength: number): string | null {
  if (!value) return null

  const cleaned = capText(
    value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim(),
    maxLength,
  )
    .trim()

  return cleaned || null
}

/**
 * Multiline hygiene for user-authored prose (notes): paragraphs are content, so newlines
 * survive. CRLF/CR become LF, control characters other than `\t` become spaces, trailing
 * whitespace is trimmed per line, runs of 3+ newlines collapse to a blank line, and the whole
 * value is capped at `maxLength` code units.
 */
export function cleanMultilineText(
  value: string | null | undefined,
  maxLength: number,
): string | null {
  if (!value) return null

  const cleaned = capText(
    value
      .replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
      .split('\n')
      .map((line) => line.replace(/[ \t]+$/, ''))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
    maxLength,
  ).trim()

  return cleaned || null
}

/** "Some_Book.v2.epub" → "Some Book v2". Never empty. */
export function titleFromFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? filename
  const stem = base.replace(/\.[^.]+$/, '')
  const cleaned = cleanText(stem.replace(/[_.]+/g, ' '), 512)
  return cleaned ?? 'Untitled'
}

/** Case-insensitive, order-preserving dedupe with a hard cap. */
export function uniqueNames(values: Array<string | null>, max: number): string[] {
  const seen = new Set<string>()
  const result: string[] = []

  for (const value of values) {
    if (!value) continue
    const key = value.toLocaleLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(value)
    if (result.length === max) break
  }

  return result
}
