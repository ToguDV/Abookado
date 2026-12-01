/**
 * The one folding rule for a search needle. The client filters with it and the
 * server registers it as the `fold` SQL function, so "sebald", "Sebald" and
 * "Sébald" are the same shelf and a search never disagrees with itself
 * (ADR-0039). It is free of Node and DOM APIs on purpose: both runtimes import
 * this file.
 */
export function foldForSearch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim()
}
