import { ApiError, bookFileUrl, type ApiErrorCode } from '../api'

/**
 * A PDF is read by byte ranges (ADR-0033). foliate's `makePDF` builds a
 * `PDFDataRangeTransport` from anything that has `size` and
 * `slice(start, end).arrayBuffer()`, so the engine needs no patch and the app
 * needs no second copy of `makePDF`: this file-shaped object answers each
 * slice with the authenticated file route and a `Range` header.
 *
 * EPUB is deliberately not here. A zip's central directory is at the end of
 * the file, so every entry lookup would be another round trip for a file that
 * is usually small; it stays a whole download (ADR-0014).
 */

/** The slice surface foliate's PDF path actually uses. */
export type RemoteSlice = { size: number; arrayBuffer(): Promise<ArrayBuffer> }

export type RemoteBookFile = {
  readonly name: string
  readonly type: string
  readonly size: number
  slice(begin: number, end: number): RemoteSlice
  arrayBuffer(): Promise<ArrayBuffer>
}

/**
 * One block is 64 KiB, the same `rangeChunkSize` pdf.js asks in. Fetching
 * whole blocks rather than exact slices means the engine's format probes
 * (`isZip` reads four bytes, `isPDF` five) and the first page share one
 * request instead of three, and a page's several small reads land in one.
 */
const BLOCK = 64 * 1024

/**
 * The bytes of one PDF, over `Range`, from the authenticated file route.
 *
 * The first block is fetched before this returns, for three reasons: the
 * `Content-Range` header is the only authoritative size (the catalogue's is a
 * hint taken at import), the engine's probes then cost nothing, and a failure
 * at this point still has a saved copy to fall back to — once pdf.js is
 * mid-open there is no clean way back.
 */
export async function openPdfRange(
  id: number,
  hint: number,
  handlers: { signal?: AbortSignal } = {},
): Promise<RemoteBookFile> {
  const first = await fetchRange(id, 0, BLOCK, handlers.signal)
  if (first.bytes.length === 0) throw new ApiError(0, 'network_error')

  let size = first.total ?? (hint > 0 ? hint : first.bytes.length)

  /* a server that ignored the range sent the whole file: keep it and answer
   * every later slice from memory instead of asking again */
  let complete: Uint8Array | null = null
  if (first.whole) {
    complete = first.bytes
    size = first.bytes.length
  }

  const blocks = new Map<number, Promise<Uint8Array>>()
  blocks.set(0, Promise.resolve(first.bytes.subarray(0, Math.min(BLOCK, size))))

  const block = async (index: number): Promise<Uint8Array> => {
    const start = index * BLOCK
    const end = Math.min(size, start + BLOCK)
    const answer = await fetchRange(id, start, end, handlers.signal)

    if (answer.whole) {
      complete = answer.bytes
      size = answer.bytes.length
      return complete.subarray(start, Math.min(end, size))
    }

    if (answer.total !== null) size = answer.total
    return answer.bytes
  }

  const read = async (begin: number, end: number): Promise<ArrayBuffer> => {
    if (complete) return toBuffer(complete.slice(begin, end))

    const firstIndex = Math.floor(begin / BLOCK)
    const lastIndex = Math.floor((end - 1) / BLOCK)
    const parts: Uint8Array[] = []

    for (let index = firstIndex; index <= lastIndex; index += 1) {
      let pending = blocks.get(index)
      if (!pending) {
        pending = block(index)
        /* a failed block is not memoised: a later read gets a new attempt */
        pending.catch(() => blocks.delete(index))
        blocks.set(index, pending)
      }
      parts.push(await pending)
    }

    const joined = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
    let offset = 0
    for (const part of parts) {
      joined.set(part, offset)
      offset += part.length
    }

    const from = begin - firstIndex * BLOCK
    return toBuffer(joined.slice(from, from + (end - begin)))
  }

  return {
    name: `book-${id}.pdf`,
    type: 'application/pdf',
    get size() {
      return size
    },
    /* `view.open` tells a source from a finished book by this method (every
     * `File` has one) and only then calls `makeBook`; without it the object is
     * taken for a book and `open` throws on `sections`. The PDF path never
     * calls it — slices are the point — but it is wired to the real bytes so a
     * caller that does gets the file rather than a lie. */
    arrayBuffer: () => read(0, size),
    slice(begin: number, end: number) {
      /* `Blob.slice` semantics: clamp into the file, never past it */
      const from = Math.max(0, Math.min(begin, size))
      const to = Math.max(from, Math.min(end, size))
      return {
        size: to - from,
        arrayBuffer: () => read(from, to),
      }
    },
  }
}

type RangeAnswer = { bytes: Uint8Array; total: number | null; whole: boolean }

async function fetchRange(
  id: number,
  begin: number,
  end: number,
  signal: AbortSignal | undefined,
): Promise<RangeAnswer> {
  let response: Response

  try {
    response = await fetch(bookFileUrl(id), {
      credentials: 'same-origin',
      signal,
      /* the whole point: no range header, no range answer */
      headers: { range: `bytes=${begin}-${end - 1}` },
    })
  } catch (failure) {
    if (signal?.aborted) throw failure
    throw new ApiError(0, 'network_error')
  }

  if (response.status === 200) {
    /* no range support behind a proxy: the body is the whole file */
    const bytes = new Uint8Array(await response.arrayBuffer())
    return { bytes, total: bytes.length, whole: true }
  }

  if (response.status !== 206) {
    let body: { error?: ApiErrorCode } | null = null
    try {
      body = (await response.json()) as { error?: ApiErrorCode }
    } catch {
      /* keep the status when the body is not JSON */
    }
    throw new ApiError(response.status, body?.error ?? 'server_error')
  }

  const range = parseContentRange(response.headers.get('content-range'))
  /* a window that is not the one asked for would corrupt the book silently */
  if (range && range.start !== begin) throw new ApiError(0, 'network_error')

  const bytes = new Uint8Array(await response.arrayBuffer())
  return { bytes, total: range?.total ?? null, whole: false }
}

type ContentRange = { start: number; total: number | null }

/** `bytes 0-65535/4194304`; the total is `*` only on a `416`. */
function parseContentRange(header: string | null): ContentRange | null {
  if (!header) return null
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/.exec(header.trim())
  if (!match) return null
  return { start: Number(match[1]), total: match[3] === '*' ? null : Number(match[3]) }
}

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  return buffer
}
