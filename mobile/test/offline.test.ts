/// <reference types="node" />
import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../lib/api.ts'
import {
  applyAnnotationPatch,
  captureOfProgress,
  createRequestFromAnnotation,
  flushAnnotationQueue,
  flushProgressQueue,
  mergeAnnotationList,
  mergeCatalogueBooks,
  mergeQueuedProgress,
  optimisticAnnotation,
  progressCapture,
  shouldAdoptServerProgress,
  type QueuedCreate,
  type QueuedDelete,
  type QueueSender,
} from '../lib/offline/queue.ts'
import type { BookSummary } from '../../shared/books.ts'
import type { ReaderAnnotation, ReadingProgress } from '../../shared/reader.ts'

function annotation(id: string, createdAt: number, overrides: Partial<ReaderAnnotation> = {}): ReaderAnnotation {
  return {
    id,
    bookId: 1,
    kind: 'highlight',
    cfi: 'locator-1',
    excerpt: 'passage',
    note: null,
    color: 'moss',
    createdAt,
    updatedAt: createdAt,
    ...overrides,
  }
}

function queuedCreate(row: ReaderAnnotation): QueuedCreate {
  return { id: row.id, bookId: row.bookId, annotation: row, capture: row.createdAt }
}

function queuedDelete(id: string, deletedAt: number): QueuedDelete {
  return { bookId: 1, id, deletedAt }
}

function progressEntry(bookId: number, capture: number) {
  return {
    bookId,
    progress: { cfi: `loc-${capture}`, fraction: 0.5, section: 2, updatedAt: capture },
    capture,
  }
}

/** A sender that records every call as `method:bookId:id?` and delegates. */
function recordingSender(
  calls: string[],
  overrides: Partial<QueueSender> = {},
): QueueSender {
  return {
    saveProgress: async (bookId, progress) => {
      calls.push(`progress:${bookId}:${progress.cfi}`)
      return {
        progress: {
          bookId,
          cfi: progress.cfi,
          fraction: progress.fraction,
          section: progress.section,
          updatedAt: 999,
        },
        applied: true,
      }
    },
    createAnnotation: async (bookId, request) => {
      calls.push(`create:${bookId}:${request.id}`)
      return annotation(request.id ?? 'minted', request.createdAt ?? 0, { bookId })
    },
    deleteAnnotation: async (bookId, annotationId) => {
      calls.push(`delete:${bookId}:${annotationId}`)
    },
    ...overrides,
  }
}

test('progress capture: the newest capture wins, an equal one keeps the queued entry', () => {
  const existing = progressEntry(1, 200)

  assert.equal(mergeQueuedProgress(existing, progressEntry(1, 100)), existing)
  assert.equal(mergeQueuedProgress(existing, progressEntry(1, 200)), existing)

  const newer = progressEntry(1, 300)
  assert.equal(mergeQueuedProgress(existing, newer), newer)
  assert.equal(mergeQueuedProgress(null, progressEntry(1, 100)).capture, 100)
  assert.equal(progressCapture({ cfi: 'x', fraction: 0, section: 0 }, 42), 42)
  assert.equal(progressCapture({ cfi: 'x', fraction: 0, section: 0, updatedAt: 7 }, 42), 7)
})

function storedProgress(
  cfi: string,
  updatedAt: number,
  capturedAt?: number,
): ReadingProgress {
  return {
    bookId: 1,
    cfi,
    fraction: 0.5,
    section: 2,
    updatedAt,
    ...(capturedAt !== undefined ? { capturedAt } : {}),
  }
}

test('the library row is adopted only when its capture is newer', () => {
  const local = storedProgress('phone-locator', 200)
  const server = storedProgress('desktop-cfi', 900, 100)

  /* the server's arrival clock is not the capture: the PC read at 100, this
   * phone read at 200, so the phone's row is the newer one */
  assert.equal(captureOfProgress(server), 100)
  assert.equal(shouldAdoptServerProgress(local, server), false)

  /* a PC read after the phone's capture wins, even though its row arrived
   * at the server later than the phone's local clock says */
  assert.equal(
    shouldAdoptServerProgress(local, storedProgress('desktop-cfi', 900, 300)),
    true,
  )

  /* a fresh phone adopts whatever the library holds */
  assert.equal(shouldAdoptServerProgress(null, server), true)

  /* an equal capture is the same write, not a newer one */
  assert.equal(
    shouldAdoptServerProgress(local, storedProgress('desktop-cfi', 900, 200)),
    false,
  )

  /* a legacy row has no capture to compare: its arrival clock is the fallback */
  assert.equal(
    shouldAdoptServerProgress(local, storedProgress('desktop-cfi', 900)),
    true,
  )
})

test('progress flush: success and applied:false both write the stored row and clear', async () => {
  const calls: string[] = []
  const sent: { capture: number; applied: boolean; updatedAt: number }[] = []
  const sender = recordingSender(calls, {
    saveProgress: async (bookId, progress) => {
      calls.push(`progress:${bookId}`)
      const refused = progress.updatedAt === 100
      return {
        progress: {
          bookId,
          cfi: 'server-row',
          fraction: 0.9,
          section: 9,
          updatedAt: 900,
        },
        applied: !refused,
      }
    },
  })

  const result = await flushProgressQueue(
    [progressEntry(1, 100), progressEntry(2, 200)],
    sender,
    {
      onSent: (entry, stored, applied) => {
        sent.push({ capture: entry.capture, applied, updatedAt: stored.updatedAt })
      },
    },
  )

  assert.deepEqual(calls, ['progress:1', 'progress:2'])
  assert.equal(result.sent, 2)
  assert.equal(result.unauthorized, false)
  assert.deepEqual(result.dropped, [])
  assert.deepEqual(sent, [
    { capture: 100, applied: false, updatedAt: 900 },
    { capture: 200, applied: true, updatedAt: 900 },
  ])
})

test('progress flush: 401 aborts the whole flush and keeps every later entry', async () => {
  const calls: string[] = []
  const sender = recordingSender(calls, {
    saveProgress: async () => {
      calls.push('progress')
      throw new ApiError(401, 'unauthorized')
    },
  })

  const result = await flushProgressQueue(
    [progressEntry(1, 100), progressEntry(2, 200)],
    sender,
    {
      onSent: () => {
        calls.push('sent')
      },
      onDropped: () => {
        calls.push('dropped')
      },
    },
  )

  assert.equal(result.unauthorized, true)
  assert.equal(result.sent, 0)
  assert.deepEqual(calls, ['progress'])
})

test('progress flush: a 5xx and a network failure keep the entry and stop', async () => {
  for (const failure of [new ApiError(503, 'server_error'), new ApiError(0, 'network_error'), new Error('boom')]) {
    const calls: string[] = []
    const sender = recordingSender(calls, {
      saveProgress: async () => {
        calls.push('progress')
        throw failure
      },
    })

    const result = await flushProgressQueue(
      [progressEntry(1, 100), progressEntry(2, 200)],
      sender,
      {
        onDropped: () => {
          calls.push('dropped')
        },
      },
    )

    assert.equal(result.sent, 0)
    assert.equal(result.unauthorized, false)
    assert.deepEqual(calls, ['progress'])
  }
})

test('progress flush: another 4xx drops only that entry and continues', async () => {
  const calls: string[] = []
  const dropped: number[] = []
  let attempts = 0
  const sender = recordingSender(calls, {
    saveProgress: async (bookId, progress) => {
      attempts += 1
      calls.push(`progress:${bookId}`)
      if (attempts === 1) throw new ApiError(400, 'invalid_request')
      return {
        progress: { bookId, cfi: progress.cfi, fraction: 0.1, section: 0, updatedAt: 1 },
        applied: true,
      }
    },
  })

  const result = await flushProgressQueue([progressEntry(1, 100), progressEntry(2, 200)], sender, {
    onDropped: (entry) => {
      dropped.push(entry.bookId)
    },
  })

  assert.deepEqual(calls, ['progress:1', 'progress:2'])
  assert.equal(result.sent, 1)
  assert.deepEqual(dropped, [1])
  assert.deepEqual(result.dropped.map((entry) => entry.bookId), [1])
})

test('annotation flush sends creates first and deletes afterwards', async () => {
  const calls: string[] = []
  const acknowledged: string[] = []
  const created = queuedCreate(annotation('a', 100))
  const removed = queuedDelete('b', 200)

  const result = await flushAnnotationQueue([created], [removed], recordingSender(calls), {
    onDeleteAcknowledged: (entry) => {
      acknowledged.push(entry.id)
    },
  })

  assert.deepEqual(calls, ['create:1:a', 'delete:1:b'])
  assert.equal(result.sent, 1)
  assert.equal(result.deleted, 1)
  assert.deepEqual(acknowledged, ['b'])
})

test('a 409 on a create is superseded: entry and local row go, the flush continues', async () => {
  const calls: string[] = []
  const superseded: string[] = []
  const sender = recordingSender(calls, {
    createAnnotation: async (bookId, request) => {
      calls.push(`create:${request.id}`)
      if (request.id === 'gone') throw new ApiError(409, 'deleted')
      return annotation(request.id ?? 'x', request.createdAt ?? 0, { bookId })
    },
  })

  const result = await flushAnnotationQueue(
    [queuedCreate(annotation('gone', 100)), queuedCreate(annotation('kept', 200))],
    [queuedDelete('old', 300)],
    sender,
    {
      onCreateSuperseded: (entry) => {
        superseded.push(entry.id)
      },
    },
  )

  assert.deepEqual(calls, ['create:gone', 'create:kept', 'delete:1:old'])
  assert.deepEqual(superseded, ['gone'])
  assert.deepEqual(result.superseded.map((entry) => entry.id), ['gone'])
  assert.equal(result.sent, 1)
  assert.equal(result.deleted, 1)
})

test('a 404 on a delete is success: acknowledged, never refused', async () => {
  const calls: string[] = []
  const acknowledged: string[] = []
  const sender = recordingSender(calls, {
    deleteAnnotation: async (bookId, annotationId) => {
      calls.push(`delete:${annotationId}`)
      throw new ApiError(404, 'not_found')
    },
  })

  const result = await flushAnnotationQueue([], [queuedDelete('a', 100), queuedDelete('b', 200)], sender, {
    onDeleteAcknowledged: (entry) => {
      acknowledged.push(entry.id)
    },
    onDeleteRefused: (entry) => {
      acknowledged.push(`refused:${entry.id}`)
    },
  })

  assert.deepEqual(calls, ['delete:a', 'delete:b'])
  assert.deepEqual(acknowledged, ['a', 'b'])
  assert.deepEqual(result.refused, [])
  assert.equal(result.deleted, 0)
})

test('a 5xx on a create keeps its place and stops before the deletes', async () => {
  const calls: string[] = []
  const sender = recordingSender(calls, {
    createAnnotation: async () => {
      calls.push('create')
      throw new ApiError(500, 'server_error')
    },
  })

  const result = await flushAnnotationQueue(
    [queuedCreate(annotation('a', 100)), queuedCreate(annotation('b', 200))],
    [queuedDelete('c', 300)],
    sender,
    {
      onCreateSent: () => {
        calls.push('sent')
      },
      onCreateDropped: () => {
        calls.push('dropped')
      },
      onDeleteAcknowledged: () => {
        calls.push('deleted')
      },
    },
  )

  assert.deepEqual(calls, ['create'])
  assert.equal(result.sent, 0)
  assert.equal(result.unauthorized, false)
})

test('a 4xx on a create drops it and continues; a 4xx on a delete is refused and continues', async () => {
  const calls: string[] = []
  const sender = recordingSender(calls, {
    createAnnotation: async (bookId, request) => {
      calls.push(`create:${request.id}`)
      if (request.id === 'bad') throw new ApiError(400, 'invalid_request')
      return annotation(request.id ?? 'x', request.createdAt ?? 0, { bookId })
    },
    deleteAnnotation: async (_bookId, annotationId) => {
      calls.push(`delete:${annotationId}`)
      if (annotationId === 'bad') throw new ApiError(400, 'invalid_request')
    },
  })

  const result = await flushAnnotationQueue(
    [queuedCreate(annotation('bad', 100)), queuedCreate(annotation('good', 200))],
    [queuedDelete('bad', 300), queuedDelete('good', 400)],
    sender,
  )

  assert.deepEqual(calls, ['create:bad', 'create:good', 'delete:bad', 'delete:good'])
  assert.deepEqual(result.dropped.map((entry) => entry.id), ['bad'])
  assert.deepEqual(result.refused.map((entry) => entry.id), ['bad'])
  assert.equal(result.sent, 1)
  assert.equal(result.deleted, 1)
})

test('a 401 on a create aborts before any delete is attempted', async () => {
  const calls: string[] = []
  const sender = recordingSender(calls, {
    createAnnotation: async () => {
      calls.push('create')
      throw new ApiError(401, 'unauthorized')
    },
  })

  const result = await flushAnnotationQueue(
    [queuedCreate(annotation('a', 100))],
    [queuedDelete('b', 200)],
    sender,
  )

  assert.equal(result.unauthorized, true)
  assert.deepEqual(calls, ['create'])
})

test('a replayed flush is idempotent: the same id is carried, not reminted', async () => {
  const calls: string[] = []
  const row = annotation('same-id', 123)
  const sender = recordingSender(calls)

  await flushAnnotationQueue([queuedCreate(row)], [], sender)
  const again = await flushAnnotationQueue([queuedCreate(row)], [], sender)

  assert.deepEqual(calls, ['create:1:same-id', 'create:1:same-id'])
  assert.equal(again.sent, 1)
})

test('the visible list is stored plus queued creates minus queued deletes, newest first', () => {
  const stored = [annotation('stored-new', 300), annotation('stored-old', 100)]
  const queued = [annotation('queued', 200), annotation('stored-old', 100)]

  const merged = mergeAnnotationList(stored, queued, new Set(['stored-new']))

  assert.deepEqual(
    merged.map((row) => row.id),
    ['queued', 'stored-old'],
  )
})

test('an optimistic create carries the server defaults, and a pending patch edits the queue row', () => {
  const row = optimisticAnnotation(
    7,
    { kind: 'highlight', cfi: 'loc-1' },
    'id-1',
    555,
  )

  assert.deepEqual(row, {
    id: 'id-1',
    bookId: 7,
    kind: 'highlight',
    cfi: 'loc-1',
    excerpt: null,
    note: null,
    color: 'moss',
    createdAt: 555,
    updatedAt: 555,
  })
  assert.equal(createRequestFromAnnotation(row).excerpt, undefined)
  assert.equal(createRequestFromAnnotation(row).createdAt, 555)

  const patched = applyAnnotationPatch({ ...row, note: 'old' }, { note: '', color: 'opal' })
  assert.equal(patched.note, null)
  assert.equal(patched.color, 'opal')
  assert.equal(applyAnnotationPatch(row, { note: 'new' }).note, 'new')
})

test('the catalogue copy merges by id, newest first, and is capped', () => {
  const book = (id: number, addedAt: number): BookSummary => ({
    id,
    title: `Book ${id}`,
    authors: [],
    format: 'epub',
    size: 1,
    addedAt,
    hasCover: false,
    coverVersion: 0,
    coverCustom: false,
    needsReview: false,
    subjects: [],
    genres: [],
    progress: null,
    lastReadAt: null,
  })

  const merged = mergeCatalogueBooks(
    [book(1, 100), book(2, 200)],
    [{ ...book(2, 200), title: 'Fresh' }, book(3, 300)],
  )
  assert.deepEqual(
    merged.map((entry) => entry.id),
    [3, 2, 1],
  )
  assert.equal(merged[1]?.title, 'Fresh')

  const capped = mergeCatalogueBooks([book(1, 1), book(2, 2), book(3, 3)], [book(4, 4)], 3)
  assert.deepEqual(
    capped.map((entry) => entry.id),
    [4, 3, 2],
  )
})
