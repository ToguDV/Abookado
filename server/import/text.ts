/** Text hygiene shared by every importer. Files are untrusted input. */

export function cleanText(value: string | null | undefined, maxLength: number): string | null {
  if (!value) return null

  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .trim()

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
