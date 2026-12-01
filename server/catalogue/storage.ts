import { mkdirSync } from 'node:fs'
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'

/**
 * Files live under `data/` and are addressed by content hash, never by the
 * name the client sent. The database stores POSIX-relative paths so the whole
 * data directory can be moved without rewriting rows.
 */
export type Storage = {
  dataDir: string
  booksDir: string
  coversDir: string
  /** Same filesystem as books/ so a rename is atomic and cheap. */
  tmpDir: string
}

export function createStorage(dataDir: string): Storage {
  const storage: Storage = {
    dataDir,
    booksDir: resolve(dataDir, 'books'),
    coversDir: resolve(dataDir, 'covers'),
    tmpDir: resolve(dataDir, 'tmp'),
  }

  for (const dir of [storage.booksDir, storage.coversDir, storage.tmpDir]) {
    mkdirSync(dir, { recursive: true })
  }
  return storage
}

export function bookRelativePath(hash: string, extension: string): string {
  return `books/${hash.slice(0, 2)}/${hash}.${extension}`
}

export function coverRelativePath(hash: string, extension: string): string {
  return `covers/${hash}.${extension}`
}

/**
 * The owner's image lives beside the file's cover, never over it: removing the
 * image has to bring the imported jacket back (ADR-0044). The bytes' own digest
 * names it, so re-uploading the same picture rewrites one file.
 */
export function customCoverRelativePath(
  bookHash: string,
  imageHash: string,
  extension: string,
): string {
  return `covers/${bookHash}-${imageHash.slice(0, 16)}.${extension}`
}

export function absolutePath(storage: Storage, relative: string): string {
  const absolute = resolve(storage.dataDir, relative)
  if (absolute !== storage.dataDir && !absolute.startsWith(storage.dataDir + sep)) {
    throw new Error(`storage: "${relative}" escapes the data directory`)
  }
  return absolute
}

export async function moveIntoPlace(storage: Storage, source: string, relative: string): Promise<void> {
  const target = absolutePath(storage, relative)
  await mkdir(dirname(target), { recursive: true })
  await rename(source, target)
}

export async function writeBytes(storage: Storage, relative: string, data: Buffer): Promise<void> {
  const target = absolutePath(storage, relative)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, data)
}

/** Best effort: a missing file is already the desired state. */
export async function removeFiles(storage: Storage, relatives: Array<string | null>): Promise<void> {
  await Promise.all(
    relatives
      .filter((relative): relative is string => Boolean(relative))
      .map((relative) => unlink(absolutePath(storage, relative)).catch(() => undefined)),
  )
}
