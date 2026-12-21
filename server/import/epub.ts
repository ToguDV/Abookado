import { posix } from 'node:path'
import { imageType } from './image.ts'
import { cleanText } from './text.ts'
import { emptyMetadata, type ExtractedMetadata } from './types.ts'
import { allChildrenText, childrenNamed, findFirst, parseXml, textContent, type XmlNode } from './xml.ts'
import { closeZip, openZip, readZipEntry } from './zip.ts'

const LIMITS = {
  container: 256 * 1024,
  opf: 4 * 1024 * 1024,
  cover: 3 * 1024 * 1024,
}

type ManifestItem = {
  id: string
  href: string
  mediaType: string
  properties: string
}

/**
 * EPUB metadata: container.xml → OPF → dc:* fields and the cover image.
 * Falls back to the first `.opf` in the archive when container.xml is missing
 * or malformed, because real files are imperfect.
 */
export function readEpubMetadata(path: string): ExtractedMetadata {
  const archive = openZip(path)

  try {
    const opfPath = findOpfPath(archive)
    if (!opfPath) return emptyMetadata()

    const opfBytes = readZipEntry(archive, opfPath, LIMITS.opf)
    if (!opfBytes) return emptyMetadata()

    const document = parseXml(decodeXml(opfBytes))
    const metadata: ExtractedMetadata = {
      title: firstField(document, 'title'),
      authors: allFields(document, 'creator'),
      subjects: allFields(document, 'subject'),
      /* filled in by `extractMetadata`: the rule table lives one level up */
      genres: [],
      language: firstField(document, 'language'),
      cover: null,
    }

    const manifest = findFirst(document, 'manifest')
    const items = childrenNamed(manifest, 'item').map(
      (item): ManifestItem => ({
        id: item.attrs.id ?? '',
        href: item.attrs.href ?? '',
        mediaType: item.attrs['media-type'] ?? '',
        properties: item.attrs.properties ?? '',
      }),
    )

    const cover = pickCover(items, metadataNode(document))
    metadata.cover = cover ? readCover(archive, opfPath, cover.href) : null

    return metadata
  } finally {
    closeZip(archive)
  }
}

function findOpfPath(archive: ReturnType<typeof openZip>): string | null {
  /* an unreadable container is like a missing one: try the archive's first OPF */
  let container: Buffer | null
  try {
    container = readZipEntry(archive, 'META-INF/container.xml', LIMITS.container)
  } catch {
    container = null
  }
  if (container) {
    const rootfile = findFirst(parseXml(decodeXml(container)), 'rootfile')
    const declared = rootfile?.attrs['full-path']
    if (declared) {
      const safe = safeZipPath(declared)
      if (safe && archive.entries.has(safe)) return safe
    }
  }

  return [...archive.entries.keys()].find((name) => name.toLowerCase().endsWith('.opf')) ?? null
}

function decodeXml(bytes: Buffer): string {
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(bytes.subarray(2))
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(bytes.subarray(2))
    }
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3))
  }
  /* XML 1.0 requires a BOM for UTF-16, but real files sometimes omit it */
  if (bytes.length >= 4) {
    if (bytes[0] === 0x3c && bytes[1] === 0x00 && bytes[2] === 0x3f && bytes[3] === 0x00) {
      return new TextDecoder('utf-16le').decode(bytes)
    }
    if (bytes[0] === 0x00 && bytes[1] === 0x3c && bytes[2] === 0x00 && bytes[3] === 0x3f) {
      return new TextDecoder('utf-16be').decode(bytes)
    }
  }
  return bytes.toString('utf8')
}

function metadataNode(document: XmlNode): XmlNode | null {
  return findFirst(document, 'metadata')
}

function firstField(document: XmlNode, name: string): string | null {
  const element = childrenNamed(metadataNode(document), name)[0]
  return cleanText(textContent(element), 512)
}

function allFields(document: XmlNode, name: string): string[] {
  return allChildrenText(metadataNode(document), name)
    .map((value) => cleanText(value, 256))
    .filter((value): value is string => Boolean(value))
}

function pickCover(
  items: ManifestItem[],
  metadata: XmlNode | null,
): { href: string } | null {
  /* EPUB 3: the manifest says it outright */
  const byProperty = items.find((item) => item.properties.split(/\s+/).includes('cover-image'))
  if (byProperty) return byProperty

  /* EPUB 2: <meta name="cover" content="…">, where content is usually an
     item id but sometimes the image path itself (seen in real files) */
  const declared = childrenNamed(metadata, 'meta').find(
    (meta) => (meta.attrs.name ?? '').toLowerCase() === 'cover',
  )?.attrs.content
  if (declared) {
    if (looksLikeImagePath(declared)) return { href: declared }
    const byId = items.find((item) => item.id === declared)
    if (byId) return byId
  }

  const images = items.filter(
    (item) => item.mediaType.startsWith('image/') || looksLikeImagePath(item.href),
  )
  return images.find((item) => /(^|\/)cover[^/]*\.(jpe?g|png|gif|webp)$/i.test(item.href)) ?? null
}

function looksLikeImagePath(value: string): boolean {
  return /\.(jpe?g|png|gif|webp)([?#]|$)/i.test(value) || value.includes('/')
}

function readCover(
  archive: ReturnType<typeof openZip>,
  opfPath: string,
  href: string,
): ExtractedMetadata['cover'] {
  const decoded = safeDecode(href.split('#')[0])
  if (!decoded) return null

  let entryPath = safeZipPath(posix.join(posix.dirname(opfPath), decoded))

  /* EPUB 2 files often say content="cover.jpg" while the image sits in
     Images/, so the declared path does not exist. Match the base name. */
  if (!entryPath || !archive.entries.has(entryPath)) {
    const wanted = posix.basename(decoded).toLowerCase()
    entryPath =
      [...archive.entries.keys()].find(
        (name) => posix.basename(name).toLowerCase() === wanted,
      ) ?? null
  }
  if (!entryPath) return null

  /* The cover is optional; an oversized or unreadable image never costs the
     book the title, authors and subjects the OPF already gave us. */
  let data: Buffer | null
  try {
    data = readZipEntry(archive, entryPath, LIMITS.cover)
  } catch {
    return null
  }
  if (!data) return null

  const type = imageType(data)
  if (!type) return null

  return { data, mime: type.mime, extension: type.extension }
}

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/** Reject absolute paths and `..` segments; entries always live inside the archive. */
function safeZipPath(value: string): string | null {
  const normalized = posix.normalize(value.replace(/\\/g, '/').replace(/^\/+/, ''))
  if (!normalized || normalized === '.' || normalized.startsWith('..')) return null
  return normalized
}
