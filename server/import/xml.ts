/**
 * A tiny, tolerant XML reader. EPUB's container.xml and OPF are simple trees;
 * pulling in a parser dependency for two files would cost more than it saves.
 * It is not a general XML implementation: no namespaces beyond stripping the
 * prefix, no DTD entities, no validation.
 */

export type XmlNode = {
  /** local name, prefix removed */
  name: string
  attrs: Record<string, string>
  children: XmlNode[]
  /** text directly inside this element, entities decoded */
  text: string
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

function isCodePoint(value: number): boolean {
  return Number.isFinite(value) && value > 0 && value <= 0x10ffff
}

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16)
      return isCodePoint(code) ? String.fromCodePoint(code) : match
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10)
      return isCodePoint(code) ? String.fromCodePoint(code) : match
    }
    return ENTITIES[entity.toLowerCase()] ?? match
  })
}

function localName(name: string): string {
  const colon = name.lastIndexOf(':')
  return (colon === -1 ? name : name.slice(colon + 1)).trim()
}

/** Index of the `>` that closes a tag, skipping `>` inside quoted attributes. */
function tagEnd(source: string, from: number): number {
  let quote = ''
  for (let index = from; index < source.length; index += 1) {
    const char = source[index]
    if (quote) {
      if (char === quote) quote = ''
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '>') {
      return index
    }
  }
  return -1
}

function parseStartTag(raw: string): { name: string; attrs: Record<string, string> } {
  const space = raw.search(/\s/)
  const name = space === -1 ? raw : raw.slice(0, space)
  const attrs: Record<string, string> = {}

  if (space !== -1) {
    const pattern = /([^\s=/]+)\s*=\s*("([^"]*)"|'([^']*)')/g
    let match: RegExpExecArray | null
    while ((match = pattern.exec(raw.slice(space))) !== null) {
      attrs[match[1]] = decodeEntities(match[3] ?? match[4] ?? '')
    }
  }

  return { name, attrs }
}

export function parseXml(source: string): XmlNode {
  const document: XmlNode = { name: '#document', attrs: {}, children: [], text: '' }
  const stack: XmlNode[] = [document]
  let cursor = 0

  const appendText = (value: string) => {
    if (value) stack[stack.length - 1].text += decodeEntities(value)
  }

  while (cursor < source.length) {
    const opening = source.indexOf('<', cursor)
    if (opening === -1) {
      appendText(source.slice(cursor))
      break
    }
    if (opening > cursor) appendText(source.slice(cursor, opening))

    if (source.startsWith('<!--', opening)) {
      const end = source.indexOf('-->', opening + 4)
      cursor = end === -1 ? source.length : end + 3
      continue
    }
    if (source.startsWith('<![CDATA[', opening)) {
      const end = source.indexOf(']]>', opening + 9)
      const raw = end === -1 ? source.slice(opening + 9) : source.slice(opening + 9, end)
      appendText(raw)
      cursor = end === -1 ? source.length : end + 3
      continue
    }
    if (source.startsWith('<?', opening)) {
      const end = source.indexOf('?>', opening + 2)
      cursor = end === -1 ? source.length : end + 2
      continue
    }
    if (source.startsWith('<!', opening)) {
      const end = source.indexOf('>', opening + 2)
      cursor = end === -1 ? source.length : end + 1
      continue
    }

    const end = tagEnd(source, opening + 1)
    if (end === -1) break

    const raw = source.slice(opening + 1, end).trim()
    cursor = end + 1

    if (raw.startsWith('/')) {
      if (stack.length > 1) stack.pop()
      continue
    }

    const selfClosing = raw.endsWith('/')
    const { name, attrs } = parseStartTag(selfClosing ? raw.slice(0, -1) : raw)
    const node: XmlNode = { name: localName(name), attrs, children: [], text: '' }

    stack[stack.length - 1].children.push(node)
    if (!selfClosing) stack.push(node)
  }

  return document
}

export function findFirst(node: XmlNode, name: string): XmlNode | null {
  if (node.name === name) return node

  for (const child of node.children) {
    const found = findFirst(child, name)
    if (found) return found
  }
  return null
}

export function childrenNamed(node: XmlNode | null, name: string): XmlNode[] {
  if (!node) return []
  return node.children.filter((child) => child.name === name)
}

export function firstChildText(node: XmlNode | null, name: string): string | null {
  const child = childrenNamed(node, name)[0]
  if (!child) return null

  const text = child.text.trim()
  return text || null
}

export function allChildrenText(node: XmlNode | null, name: string): string[] {
  return childrenNamed(node, name)
    .map((child) => child.text.trim())
    .filter(Boolean)
}

/** All text inside an element, nested tags included. */
export function textContent(node: XmlNode | null): string | null {
  if (!node) return null

  let text = node.text
  for (const child of node.children) text += ` ${textContent(child) ?? ''}`

  const cleaned = text.replace(/\s+/g, ' ').trim()
  return cleaned || null
}
