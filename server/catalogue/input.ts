import type { BookFormat } from '../../shared/books.ts'
import { cleanText, uniqueNames } from '../import/text.ts'

export function originalNameOf(filename: string | undefined, format: BookFormat): string {
  const base = (filename ?? '').split(/[\\/]/).pop() ?? ''
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255)
  return cleaned || `upload.${format}`
}

/** " " and control characters are not a title. */
export function cleanRequired(value: string, max: number): string | null {
  return cleanText(value, max)
}

export function cleanSubjects(values: string[]): string[] {
  return uniqueNames(
    values.map((value) => cleanText(value, 120)),
    20,
  )
}

export function cleanAuthors(values: string[]): string[] {
  return uniqueNames(
    values.map((value) => cleanText(value, 200)),
    5,
  )
}
