/// <reference types="node" />
import assert from 'node:assert/strict'
import test from 'node:test'
import type { SQLiteDatabase } from 'expo-sqlite'
import { ApiError, type ApiClient } from '../lib/api.ts'
import {
  applyAnnotationPatch,
  captureOfProgress,
  catalogueDeleteBatches,
  cataloguePruneIds,
  createPatchFromQueue,
  createRequestFromAnnotation,
  drainBeforeReset,
  emptyAnnotationFlushResult,
  flushAnnotationQueue,
  flushProgressQueue,
  isSameStoreGeneration,
  leaveServer,
  mergeAnnotationList,
  mergeCatalogueBooks,
  mergeQueuedProgress,
  newerQueuedCreate,
  optimisticAnnotation,
  originVerdict,
  PRUNE_DELETE_BATCH,
  progressCapture,
  queuedCreatePatch,
  reconcileStore,
  refusalsOf,
  refusedCount,
  rememberSyncedIds,
  resetStore,
  shouldAdoptServerProgress,
  takeSyncedIds,
  writesToDrain,
  type QueuedCreate,
  type QueuedDelete,
  type QueuedProgress,
  type QueueSender,
  type TrackedWrite,
} from '../lib/offline/queue.ts'
import { pruneCatalogue, type PruneExecutor } from '../lib/offline/prune.ts'
import { flushAllQueues, type QueueStore } from '../lib/offline/sync.ts'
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

function queuedCreate(row: ReaderAnnotation, live = false): QueuedCreate {
  return { id: row.id, bookId: row.bookId, annotation: row, capture: row.createdAt, live }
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
    updateAnnotation: async (bookId, annotationId, patch) => {
      calls.push(`patch:${bookId}:${annotationId}:${patch.note ?? ''}`)
      return annotation(annotationId, 0, { bookId, note: patch.note ?? null })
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

test('a book saved on the phone is never pruned out of the catalogue', () => {
  const rows = [
    { id: 1, addedAt: 10 },
    { id: 2, addedAt: 20 },
    { id: 3, addedAt: 30 },
    { id: 4, addedAt: 40 },
  ]

  /* the copy keeps the newest two; the oldest is deleted — unless its bytes
   * are on this phone, which is why ADR-0039 writes a saved book into the copy
   * at all. Without the exemption the row went and the file could not open. */
  assert.deepEqual(
    cataloguePruneIds({ rows, savedIds: new Set([1]), limit: 2 }),
    [2],
  )
  assert.deepEqual(
    cataloguePruneIds({ rows, savedIds: new Set(), limit: 2 }),
    [1, 2],
  )
  /* a saved book is kept even when it is the oldest row by a wide margin: the
   * prune only takes the rows this phone is not keeping bytes for */
  assert.deepEqual(
    cataloguePruneIds({ rows, savedIds: new Set([1, 2]), limit: 1 }),
    [3],
  )
})

test('a complete walk deletes what the library no longer has; a partial one deletes nothing', () => {
  const rows = [
    { id: 1, addedAt: 10 },
    { id: 2, addedAt: 20 },
    { id: 3, addedAt: 30 },
  ]

  /* every page was walked: a row the walk did not name belongs to a book the
   * owner deleted on the desktop, so the offline shelf stops offering it */
  assert.deepEqual(
    cataloguePruneIds({ rows, savedIds: new Set(), walkIds: new Set([1, 3]) }),
    [2],
  )
  /* an incomplete walk (a search, a chip, a page that is not the last) passes
   * no ids, and then the copy keeps every row inside the limit */
  assert.deepEqual(
    cataloguePruneIds({ rows, savedIds: new Set() }),
    [],
  )
  /* a walk that no longer names a saved book still does not take it away: the
   * bytes on this phone are the owner's, not the library's to delete */
  assert.deepEqual(
    cataloguePruneIds({ rows, savedIds: new Set([2]), walkIds: new Set([1, 3]) }),
    [],
  )
})

test('the store origin decides replay from reset', () => {
  /* a fresh install, or a database from before the origin was recorded: the
   * first stored address claims it and its queue may be replayed */
  assert.equal(originVerdict(null, 'http://192.168.1.10:8787'), 'claim')
  /* the rows were written for this address: replay them */
  assert.equal(
    originVerdict('http://192.168.1.10:8787', 'http://192.168.1.10:8787'),
    'same',
  )
  /* another library: its book ids mean other books, so nothing here is sent */
  assert.equal(
    originVerdict('http://192.168.1.10:8787', 'https://library.example'),
    'foreign',
  )
  /* no stored address to compare against yet */
  assert.equal(originVerdict('http://192.168.1.10:8787', null), 'unknown')
  assert.equal(originVerdict(null, null), 'unknown')
})

test('leaving a server flushes what it owes, and refuses when the queue cannot go', async () => {
  /* something is queued and the library answers: the pass empties the queue,
   * and only then is the store cleared */
  let pending = 2
  const order: string[] = []
  const outcome = await leaveServer({
    pending: async () => pending,
    flush: async () => {
      order.push('flush')
      pending = 0
      return { pending }
    },
    reset: async () => {
      order.push('clear')
    },
  })
  assert.equal(outcome, 'reset')
  assert.deepEqual(order, ['flush', 'clear'])

  /* nothing queued: the store is cleared without a request */
  const idle: string[] = []
  assert.equal(
    await leaveServer({
      pending: async () => 0,
      flush: async () => {
        idle.push('flush')
        return { pending: 0 }
      },
      reset: async () => {
        idle.push('clear')
      },
    }),
    'reset',
  )
  assert.deepEqual(idle, ['clear'])

  /* the library could not be reached (the flush answers nothing), or it took
   * some entries and refused the rest: either way the change is refused and
   * the queue keeps the only copy of what is still waiting */
  for (const flush of [
    async () => null,
    async () => ({ pending: 2 }),
  ]) {
    const refused: string[] = []
    assert.equal(
      await leaveServer({
        pending: async () => 2,
        flush: async () => {
          refused.push('flush')
          return flush()
        },
        reset: async () => {
          refused.push('clear')
        },
      }),
      'refused',
    )
    assert.deepEqual(refused, ['flush'])
  }
})

test('the owner can discard the queue when the library it belongs to is gone', async () => {
  const taken: string[] = []
  const outcome = await leaveServer(
    {
      pending: async () => {
        taken.push('pending')
        return 3
      },
      flush: async () => {
        taken.push('flush')
        return null
      },
      reset: async () => {
        taken.push('clear')
      },
    },
    { discardPending: true },
  )

  /* the library is gone: no pass can ever send those rows, so the owner's
   * explicit choice goes straight to the clear — a refusal here would leave
   * the phone addressed to a server that does not exist */
  assert.equal(outcome, 'reset')
  assert.deepEqual(taken, ['clear'])

  /* and it stays the destructive path: the default never clears a queue */
  const kept: string[] = []
  assert.equal(
    await leaveServer({
      pending: async () => 1,
      flush: async () => null,
      reset: async () => {
        kept.push('clear')
      },
    }),
    'refused',
  )
  assert.deepEqual(kept, [])
})

test('a claim that failed is not remembered, so the next pass claims the store', async () => {
  const address = 'http://192.168.1.10:8787'
  let origin: string | null = null
  let puts = 0
  let clears = 0
  let reloads = 0
  let readFails = true

  const steps = {
    readOrigin: async () => {
      if (readFails) throw new Error('store is locked')
      return origin
    },
    clear: async () => {
      clears += 1
      origin = null
    },
    putOrigin: async (claimed: string) => {
      puts += 1
      origin = claimed
    },
    reload: async () => {
      reloads += 1
    },
  }

  /* the boot pass could not read the store: it says so instead of claiming to
   * have settled the address, which is what let one transient failure silence
   * every flush for the life of the process */
  assert.equal(await reconcileStore(address, steps), 'failed')
  assert.equal(origin, null)
  assert.deepEqual([puts, clears, reloads], [0, 0, 0])

  /* the next attempt finds an unclaimed store and claims it */
  readFails = false
  assert.equal(await reconcileStore(address, steps), 'claimed')
  assert.equal(origin, address)
  assert.deepEqual([puts, clears, reloads], [1, 0, 1])

  /* and once claimed against this address, a pass is a no-op: nothing to
   * claim means nothing is written and nothing is reloaded */
  assert.equal(await reconcileStore(address, steps), 'same')
  assert.deepEqual([puts, clears, reloads], [1, 0, 1])
})

test('a store of another library is emptied before it is claimed', async () => {
  const kept: string[] = []
  let origin: string | null = 'http://192.168.1.10:8787'
  const outcome = await reconcileStore('https://library.example', {
    readOrigin: async () => origin,
    clear: async () => {
      kept.push('clear')
      origin = null
    },
    putOrigin: async (claimed: string) => {
      kept.push(`put ${claimed}`)
      origin = claimed
    },
    reload: async () => {
      kept.push('reload')
    },
  })

  /* the other library's rows are emptied first: its queued writes carry book
   * ids that would land on other books here */
  assert.equal(outcome, 'cleared')
  assert.deepEqual(kept, ['clear', 'put https://library.example', 'reload'])
})

test('the prune deletes in batches no statement can outgrow', () => {
  /* SQLite before 3.32 — Android 12 and below, and minSdk here is 24 — binds
   * at most 999 variables, so a 1000-row prune built as one statement failed
   * inside the walk's transaction and remembered nothing at all */
  assert.ok(PRUNE_DELETE_BATCH < 999)

  assert.deepEqual(catalogueDeleteBatches([]), [])

  const ids = Array.from({ length: 1200 }, (_, index) => index + 1)
  const batches = catalogueDeleteBatches(ids)
  assert.equal(batches.length, 3)
  for (const batch of batches) {
    assert.ok(batch.length > 0)
    assert.ok(batch.length <= PRUNE_DELETE_BATCH)
  }
  /* every doomed id is deleted exactly once */
  assert.deepEqual(batches.flat(), ids)

  /* a prune at the limit itself is one statement today, and stays legal */
  const full = catalogueDeleteBatches(Array.from({ length: 1000 }, (_, index) => index))
  assert.ok(full.every((batch) => batch.length <= 999))
})

test('a full prune issues bounded statements and never deletes a saved book', async () => {
  /* the copy holds 1200 books and the walk named only the newest: 1000 rows
   * go in one pass, which is exactly the statement that bound a parameter per
   * id and failed on Android 12 and below */
  const rows = Array.from({ length: 1200 }, (_, index) => ({
    book_id: index + 1,
    added_at: index + 1,
  }))
  const saved = [{ book_id: 1 }]
  const bound: number[][] = []
  const deleted: number[] = []

  const prune: PruneExecutor = {
    getAllAsync: async <Row>(sql: string): Promise<Row[]> =>
      (sql.includes('saved_book') ? saved : rows) as unknown as Row[],
    runAsync: async (sql, params) => {
      /* SQLite < 3.32 answers `too many SQL variables` past 999 */
      assert.ok(params.length <= 999, `${String(params.length)} bound variables`)
      assert.match(sql, /^DELETE FROM catalogue WHERE book_id IN \(\?(, \?)+\)$/)
      bound.push(params)
      deleted.push(...params)
    },
  }

  await pruneCatalogue(prune, new Set([1200]))

  /* 1199 rows are gone (1200 minus the one the walk named) and the saved book
   * is not among them, however old it is */
  assert.equal(deleted.length, 1198)
  assert.ok(!deleted.includes(1))
  assert.ok(!deleted.includes(1200))
  assert.equal(new Set(deleted).size, deleted.length)
  assert.equal(bound.length, 3)
  assert.ok(bound.every((batch) => batch.length <= PRUNE_DELETE_BATCH))

  /* nothing doomed, nothing deleted */
  const quiet: PruneExecutor = {
    getAllAsync: async <Row>(sql: string): Promise<Row[]> =>
      (sql.includes('saved_book')
        ? [{ book_id: 1 }]
        : [
            { book_id: 1, added_at: 1 },
            { book_id: 2, added_at: 2 },
          ]) as unknown as Row[],
    runAsync: async () => {
      assert.fail('a prune with nothing doomed must not run a statement')
    },
  }
  await pruneCatalogue(quiet, new Set([1, 2]))
})

test('a create edited while its request was in flight answers with the whole revision', () => {
  const sent = queuedCreate(annotation('a', 100, { note: 'first', color: 'moss' }))

  /* the queued row is still the row that was sent: its answer settles it */
  assert.equal(createPatchFromQueue(sent, queuedCreate(annotation('a', 100, { note: 'first' }))), null)
  /* an entry that is already gone has nothing left to compare */
  assert.equal(createPatchFromQueue(sent, null), null)

  /* the note is the newest word and must go out, not be deleted — with the
   * capture it was made at, so the library can order it (ADR-0078) */
  const renoted = queuedCreate(annotation('a', 100, { note: 'second', color: 'moss' }))
  assert.deepEqual(createPatchFromQueue(sent, renoted), { note: 'second', updatedAt: 100 })

  /* a cleared note is a clear on the wire, not `null` */
  const cleared = queuedCreate(annotation('a', 100, { note: null, color: 'moss' }))
  assert.deepEqual(createPatchFromQueue(sent, cleared), { note: '', updatedAt: 100 })

  /* the colour patch travels beside the note, or on its own */
  const recoloured = queuedCreate(annotation('a', 100, { note: 'first', color: 'opal' }))
  assert.deepEqual(createPatchFromQueue(sent, recoloured), { color: 'opal', updatedAt: 100 })
  assert.deepEqual(
    createPatchFromQueue(sent, queuedCreate(annotation('a', 100, { note: 'third', color: 'opal' }))),
    { note: 'third', color: 'opal', updatedAt: 100 },
  )
})

test('the annotation flush reports what it stored, dropped, refused and superseded', async () => {
  const calls: string[] = []
  const sender = recordingSender(calls, {
    createAnnotation: async (bookId, request) => {
      calls.push(`create:${request.id}`)
      if (request.id === 'gone') throw new ApiError(409, 'deleted')
      if (request.id === 'refused') throw new ApiError(400, 'invalid_request')
      return annotation(request.id ?? 'x', request.createdAt ?? 0, { bookId })
    },
    deleteAnnotation: async (_bookId, annotationId) => {
      calls.push(`delete:${annotationId}`)
      if (annotationId === 'stuck') throw new ApiError(403, 'server_error')
    },
  })

  const result = await flushAnnotationQueue(
    [
      queuedCreate(annotation('kept', 100)),
      queuedCreate(annotation('gone', 200)),
      queuedCreate(annotation('refused', 300)),
    ],
    [queuedDelete('stuck', 400), queuedDelete('fine', 500)],
    sender,
  )

  assert.deepEqual(calls, ['create:kept', 'create:gone', 'create:refused', 'delete:stuck', 'delete:fine'])
  assert.deepEqual(result.stored.map((entry) => entry.id), ['kept'])
  assert.deepEqual(result.dropped.map((entry) => entry.id), ['refused'])
  assert.deepEqual(result.superseded.map((entry) => entry.id), ['gone'])
  assert.deepEqual(result.refused.map((entry) => entry.id), ['stuck'])
  assert.equal(result.sent, 1)
  assert.equal(result.deleted, 1)
  assert.equal(result.unauthorized, false)
  assert.deepEqual(emptyAnnotationFlushResult().stored, [])
  /* every refusal is counted, split by what happens to it: the create's row
   * stays, the refused removal comes back, the refused position is gone */
  const refusals = refusalsOf({ sent: 0, dropped: [progressEntry(1, 1)], unauthorized: false }, result)
  assert.deepEqual(refusals, { kept: 1, removals: 1, positions: 1 })
  assert.equal(refusedCount(refusals), 3)
})

test('a hook that fails is this device failing, not the library refusing the entry', async () => {
  const calls: string[] = []
  const sender = recordingSender(calls)

  /* the patch a flush sends for an edited create can be refused; read as the
   * create's own verdict it would delete the only copy of the owner's text */
  await assert.rejects(
    flushAnnotationQueue(
      [queuedCreate(annotation('a', 100)), queuedCreate(annotation('b', 200))],
      [],
      sender,
      {
        onCreateSent: () => {
          throw new ApiError(403, 'server_error')
        },
      },
    ),
  )

  /* the pass stopped at the hook: nothing after it was attempted */
  assert.deepEqual(calls, ['create:1:a'])
})

test('the store generation is the reset epoch: a pass from before it can write nothing', () => {
  assert.equal(isSameStoreGeneration(0, 0), true)
  assert.equal(isSameStoreGeneration(0, 1), false)
  assert.equal(isSameStoreGeneration(4, 3), false)
})

test('the reset drain waits for the writes that started before the bump, not after', async () => {
  let release!: () => void
  const startedBefore = new Promise<void>((resolve) => {
    release = resolve
  })
  const order: string[] = []
  const oldWrite: TrackedWrite = {
    generation: 3,
    running: startedBefore.then(() => {
      order.push('before')
    }),
  }
  /* a write that begins once the epoch already moved belongs to the store
   * being filled, so the drain must not take it */
  const newWrite: TrackedWrite = {
    generation: 4,
    running: Promise.resolve().then(() => {
      order.push('after')
    }),
  }
  const writes = new Set<TrackedWrite>([oldWrite, newWrite])

  assert.deepEqual(writesToDrain(writes, 4), [oldWrite.running])
  assert.deepEqual(writesToDrain(new Set([newWrite]), 4), [])

  const drained = drainBeforeReset(writes, 4).then(() => {
    order.push('drained')
  })
  await new Promise((resolve) => setTimeout(resolve, 0))

  /* the write from after the bump ran, and the drain is still waiting on the
   * one from before it: only that snapshot can land in the emptied store */
  assert.deepEqual(order, ['after'])

  release()
  await drained
  assert.deepEqual(order, ['after', 'before', 'drained'])
})

test('the reset drain also outlives the flush already in flight', async () => {
  let release!: () => void
  const flush = new Promise<void>((resolve) => {
    release = resolve
  })
  let drained = false
  const drain = drainBeforeReset([], 1, flush).then(() => {
    drained = true
  })

  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(drained, false)

  release()
  await drain
  assert.equal(drained, true)
})

test('reset moves the epoch and empties the store only after the old writes land', async () => {
  let release!: () => void
  const startedBefore = new Promise<void>((resolve) => {
    release = resolve
  })
  const order: string[] = []

  const reset = resetStore({
    bumpGeneration: () => {
      order.push('bump')
      return 8
    },
    writes: () =>
      new Set<TrackedWrite>([
        {
          generation: 7,
          running: startedBefore.then(() => {
            order.push('write')
          }),
        },
        {
          generation: 8,
          running: Promise.resolve().then(() => {
            order.push('late')
          }),
        },
      ]),
    flush: () => null,
    clear: async () => {
      order.push('clear')
    },
    deleteFiles: async () => {
      order.push('files')
    },
  })

  await new Promise((resolve) => setTimeout(resolve, 0))
  /* the epoch moved and the post-bump write ran, but the write from before
   * the switch is still in flight: the store must still be untouched */
  assert.deepEqual(order, ['bump', 'late'])

  release()
  await reset
  assert.deepEqual(order, ['bump', 'late', 'write', 'clear', 'files'])
})

test('ids a flush stored are kept for the next list read and then spent', () => {
  let synced = rememberSyncedIds(new Map(), 1, ['a', 'b'])
  synced = rememberSyncedIds(synced, 1, ['c'])
  synced = rememberSyncedIds(synced, 2, ['other'])
  assert.deepEqual([...(synced.get(1) ?? [])], ['a', 'b', 'c'])

  /* the read that may be blind to them keeps all three, then they are spent */
  const first = takeSyncedIds(synced, 1)
  assert.deepEqual([...first.keep].sort(), ['a', 'b', 'c'])
  assert.equal(first.rest.has(1), false)
  assert.deepEqual([...(first.rest.get(2) ?? [])], ['other'])

  /* a later read has nothing to protect, and the map is unchanged */
  const second = takeSyncedIds(first.rest, 1)
  assert.equal(second.keep.size, 0)
  assert.equal(second.rest, first.rest)

  /* no ids added leaves the same map, so a pass with nothing stored is free */
  assert.equal(rememberSyncedIds(second.rest, 3, []), second.rest)
  assert.equal((second.rest.get(2) ?? new Set()).size, 1)
})

/* --------------------------------------------------- the pass, wired to a store -- */

/*
 * `sync.ts` takes the store as a parameter, so the pass that used to be
 * hand-checked on a device runs here against a fake: the rows it reads are
 * fields, the rows it writes are recorded. What the fake does not do is decide
 * anything — the purge rule of `commitAnnotationSent` is the pure
 * `newerQueuedCreate` above, and `store.ts` is where the SQL lives.
 */

type FakeStore = {
  progress: QueuedProgress[]
  creates: QueuedCreate[]
  deletes: QueuedDelete[]
  positions: Map<number, ReadingProgress>
  /** The local row each pass left, by annotation id. */
  rows: Map<string, ReaderAnnotation>
  settled: string[]
  live: string[]
  gone: string[]
  removed: string[]
}

function fakeStoreState(overrides: Partial<FakeStore> = {}): FakeStore {
  return {
    progress: [],
    creates: [],
    deletes: [],
    positions: new Map<number, ReadingProgress>(),
    rows: new Map<string, ReaderAnnotation>(),
    settled: [],
    live: [],
    gone: [],
    removed: [],
    ...overrides,
  }
}

function fakeStore(state: FakeStore): QueueStore {
  return {
    listQueuedProgress: async () => state.progress,
    getQueuedProgress: async (_db, bookId) =>
      state.progress.find((entry) => entry.bookId === bookId) ?? null,
    deleteQueuedProgress: async (_db, bookId, capture) => {
      state.progress = state.progress.filter(
        (entry) => entry.bookId !== bookId || entry.capture !== capture,
      )
    },
    putPosition: async (_db, progress) => {
      state.positions.set(progress.bookId, progress)
    },
    listQueuedCreates: async () => state.creates,
    getQueuedCreate: async (_db, id) => state.creates.find((entry) => entry.id === id) ?? null,
    deleteQueuedCreate: async (_db, id) => {
      state.creates = state.creates.filter((entry) => entry.id !== id)
    },
    listQueuedDeletes: async () => state.deletes,
    deleteQueuedDelete: async (_db, bookId, id) => {
      state.deletes = state.deletes.filter((entry) => entry.bookId !== bookId || entry.id !== id)
    },
    commitAnnotationSent: async (_db, sent, answer) => {
      state.settled.push(sent.id)
      state.creates = state.creates.filter((entry) => entry.id !== sent.id)
      state.rows.set(sent.id, answer)
    },
    commitAnnotationLive: async (_db, entry) => {
      state.live.push(entry.id)
      /* the real store marks the queued row live and stores the copy it is
       * given, so the entry the next pass reads carries both */
      state.creates = state.creates.map((queued) =>
        queued.id === entry.id
          ? { ...queued, annotation: entry.annotation, live: true }
          : queued,
      )
      state.rows.set(entry.id, entry.annotation)
    },
    commitAnnotationGone: async (_db, entry) => {
      state.gone.push(entry.id)
      state.creates = state.creates.filter((queued) => queued.id !== entry.id)
      state.rows.delete(entry.id)
    },
    commitAnnotationRemoved: async (_db, entry) => {
      state.removed.push(entry.id)
      state.deletes = state.deletes.filter(
        (queued) => queued.bookId !== entry.bookId || queued.id !== entry.id,
      )
    },
    countQueues: async () => ({
      creates: state.creates.length,
      deletes: state.deletes.length,
      progress: state.progress.length,
    }),
  }
}

/** The store handle is opaque here: every fake method ignores it. */
const NO_DB = null as unknown as SQLiteDatabase

function fakeApi(calls: string[], overrides: Record<string, unknown> = {}): ApiClient {
  return {
    saveProgress: async (bookId: number, progress: { cfi: string }) => {
      calls.push(`progress:${bookId}:${progress.cfi}`)
      return {
        progress: {
          bookId,
          cfi: progress.cfi,
          fraction: 0.5,
          section: 2,
          updatedAt: 999,
        },
        applied: true,
      }
    },
    createAnnotation: async (bookId: number, request: { id?: string; createdAt?: number }) => {
      calls.push(`create:${bookId}:${request.id ?? 'minted'}`)
      return annotation(request.id ?? 'minted', request.createdAt ?? 0, { bookId })
    },
    updateAnnotation: async (
      bookId: number,
      annotationId: string,
      patch: { note?: string },
    ) => {
      calls.push(`patch:${bookId}:${annotationId}:${patch.note ?? ''}`)
      /* the port answers the row and whether the capture won, not a bare row */
      return {
        annotation: annotation(annotationId, 0, { bookId, note: patch.note ?? null }),
        applied: true,
      }
    },
    deleteAnnotation: async (bookId: number, annotationId: string) => {
      calls.push(`delete:${bookId}:${annotationId}`)
    },
    ...overrides,
  } as unknown as ApiClient
}

test('a sync reports what is still queued after the annotations were drained', async () => {
  const state = fakeStoreState({ creates: [queuedCreate(annotation('a', 100))] })
  const calls: string[] = []
  const result = await flushAllQueues(fakeStore(state), NO_DB, fakeApi(calls))

  /* the queue is empty when the pass ends, and the report says so: counting
   * it before the drain made a successful sync claim changes were waiting */
  assert.deepEqual(calls, ['create:1:a'])
  assert.equal(result.annotations.sent, 1)
  assert.deepEqual(state.creates, [])
  assert.equal(result.unauthorized, false)
  assert.equal(result.pending, 0)
})

test('a pass the library could not reach reports the depth it kept', async () => {
  const state = fakeStoreState({
    creates: [queuedCreate(annotation('a', 100))],
    deletes: [queuedDelete('b', 200)],
    progress: [progressEntry(1, 300)],
  })
  const calls: string[] = []
  const api = fakeApi(calls, {
    createAnnotation: async () => {
      calls.push('create:down')
      throw new ApiError(503, 'server_error')
    },
    saveProgress: async () => {
      calls.push('progress:down')
      throw new ApiError(503, 'server_error')
    },
  })

  const result = await flushAllQueues(fakeStore(state), NO_DB, api)

  /* a 503 on progress keeps that entry and stops the position pass, not the
   * annotations: only a 401 stops everything, and a 503 on the create keeps
   * its entry too, so all three are still queued when the pass ends */
  assert.deepEqual(calls, ['progress:down', 'create:down'])
  assert.equal(result.annotations.sent, 0)
  assert.equal(result.pending, 3)
})

test('a create the library already holds replays as a patch, never a second create', async () => {
  const state = fakeStoreState({
    creates: [queuedCreate(annotation('a', 100, { note: 'newest' }), true)],
  })
  const calls: string[] = []

  await flushAllQueues(fakeStore(state), NO_DB, fakeApi(calls))

  /* a POST of a live id answers with the stored copy and updates nothing, so
   * the newer text would be overwritten on the pass after this one */
  assert.deepEqual(calls, ['patch:1:a:newest'])
  assert.deepEqual(state.settled, ['a'])
  assert.deepEqual(state.creates, [])
})

test('an edit that lands inside the create marks it live before its patch is sent', async () => {
  const sent = queuedCreate(annotation('a', 100, { note: 'first' }))
  /* the row the queue holds now: the edit landed while the create travelled */
  const edited = queuedCreate(annotation('a', 100, { note: 'second' }))
  const state = fakeStoreState({ creates: [sent] })
  const queues = fakeStore(state)
  queues.getQueuedCreate = async () => edited

  const calls: string[] = []
  const api = fakeApi(calls, {
    updateAnnotation: async () => {
      calls.push('patch:down')
      throw new ApiError(503, 'server_error')
    },
  })

  /* the library took the create; the patch derived from the edit could not
   * be sent, and the failure leaves the pass through the hook */
  await assert.rejects(flushAllQueues(queues, NO_DB, api))

  /* the entry is live before the patch was attempted, so it still carries the
   * newest words and the next pass can only replay it as a patch */
  assert.deepEqual(calls, ['create:1:a', 'patch:down'])
  assert.deepEqual(state.live, ['a'])
  assert.deepEqual(state.settled, [])
  assert.equal(state.creates.length, 1)
  assert.equal(state.creates[0].live, true)
  assert.equal(state.creates[0].annotation.note, 'second')

  const replayCalls: string[] = []
  await flushAllQueues(queues, NO_DB, fakeApi(replayCalls))
  assert.deepEqual(replayCalls, ['patch:1:a:second'])
  assert.deepEqual(state.creates, [])
})

test('a create whose answer was lost replays as a patch and keeps the edit made meanwhile', async () => {
  /* the first POST reached the library carrying 'first' and its answer never
   * came back (the 20 s request timeout, or the process killed inside it), so
   * the entry stayed a create; the owner then edited the note to 'second'
   * through *Edit note*, which writes the queue entry and nothing else */
  const state = fakeStoreState({
    creates: [queuedCreate(annotation('a', 100, { note: 'second', updatedAt: 200 }))],
  })
  const calls: string[] = []
  /* the library still holds the row that first POST made: a POST of a live id
   * answers with the stored copy and updates nothing. Its capture is the
   * create's, 100 — older than the edit's 200. */
  const api = fakeApi(calls, {
    createAnnotation: async (bookId: number, request: { id?: string; createdAt?: number }) => {
      calls.push(`create:${bookId}:${request.id ?? 'minted'}`)
      return annotation(request.id ?? 'minted', request.createdAt ?? 0, {
        bookId,
        note: 'first',
        capturedAt: 100,
      })
    },
  })

  await flushAllQueues(fakeStore(state), NO_DB, api)

  /* the queued copy is newer than the row the answer carries, so the difference
   * is the patch this entry still owes: read as "nothing changed", it settles
   * the entry and puts the stale words back over the owner's, which exist
   * nowhere else (ADR-0073) */
  assert.deepEqual(calls, ['create:1:a', 'patch:1:a:second'])
  assert.equal(state.rows.get('a')?.note, 'second')
  assert.deepEqual(state.creates, [])
})

test('a note the library normalised is not a second write', async () => {
  /* the phone trims the ends of a note; the library cleans every line. The
   * answer therefore differs from the queued copy without anybody editing — and
   * a patch for it would write the same words back, once per create */
  const state = fakeStoreState({
    creates: [queuedCreate(annotation('a', 100, { note: 'a line  ' }))],
  })
  const calls: string[] = []
  const api = fakeApi(calls, {
    createAnnotation: async (bookId: number, request: { id?: string; createdAt?: number }) => {
      calls.push(`create:${bookId}:${request.id ?? 'minted'}`)
      return annotation(request.id ?? 'minted', request.createdAt ?? 0, {
        bookId,
        note: 'a line',
        capturedAt: 100,
      })
    },
  })

  await flushAllQueues(fakeStore(state), NO_DB, api)

  assert.deepEqual(calls, ['create:1:a'])
  assert.equal(state.rows.get('a')?.note, 'a line')
  assert.deepEqual(state.creates, [])
})

test('an edit another device captured later is not overwritten', async () => {
  /* the answer carries a row a device captured at 300; this phone's copy was
   * captured at 100, so its words are the older ones and the library's win
   * (ADR-0040). Sending them would also leave this row's capture describing
   * text it no longer holds (ADR-0078). */
  const state = fakeStoreState({
    creates: [queuedCreate(annotation('a', 100, { note: 'the phone note', color: 'opal' }))],
  })
  const calls: string[] = []
  const api = fakeApi(calls, {
    createAnnotation: async (bookId: number, request: { id?: string; createdAt?: number }) => {
      calls.push(`create:${bookId}:${request.id ?? 'minted'}`)
      return annotation(request.id ?? 'minted', request.createdAt ?? 0, {
        bookId,
        note: 'the desktop note',
        color: 'sage',
        capturedAt: 300,
      })
    },
  })

  await flushAllQueues(fakeStore(state), NO_DB, api)

  assert.deepEqual(calls, ['create:1:a'])
  assert.equal(state.rows.get('a')?.note, 'the desktop note')
  assert.equal(state.rows.get('a')?.color, 'sage')
  assert.deepEqual(state.creates, [])
})

test('a create the library answered with the copy that was sent settles on one call', async () => {
  const state = fakeStoreState({
    creates: [queuedCreate(annotation('a', 100, { note: 'first' }))],
  })
  const calls: string[] = []
  const api = fakeApi(calls, {
    createAnnotation: async (bookId: number, request: { id?: string; createdAt?: number }) => {
      calls.push(`create:${bookId}:${request.id ?? 'minted'}`)
      return annotation(request.id ?? 'minted', request.createdAt ?? 0, {
        bookId,
        note: 'first',
      })
    },
  })

  await flushAllQueues(fakeStore(state), NO_DB, api)

  /* the answer is the row that was sent: nothing is owed, so the pass is one
   * create and no patch */
  assert.deepEqual(calls, ['create:1:a'])
  assert.equal(state.rows.get('a')?.note, 'first')
  assert.deepEqual(state.creates, [])
})

test('a pass from before the store moved writes nothing it was answered', async () => {
  const state = fakeStoreState({
    progress: [progressEntry(1, 100)],
    creates: [queuedCreate(annotation('a', 100))],
  })
  const calls: string[] = []

  const result = await flushAllQueues(fakeStore(state), NO_DB, fakeApi(calls), {
    generation: 0,
    currentGeneration: () => 1,
  })

  /* the answers went out under the old address; no row of the new store is
   * written from them, and the queues keep their entries for the next one */
  assert.equal(calls.length, 2)
  assert.equal(state.positions.size, 0)
  assert.deepEqual(state.settled, [])
  assert.equal(state.creates.length, 1)
  assert.equal(state.progress.length, 1)
  assert.equal(result.pending, 2)
})

test('a newer copy is kept as the patch it is, so no replay can drop it', () => {
  const sent = queuedCreate(annotation('a', 100, { note: 'first' }))

  /* the copy queued now is the copy that was sent: the answer settles it */
  assert.equal(newerQueuedCreate(sent, queuedCreate(annotation('a', 100, { note: 'first' }))), null)
  assert.equal(newerQueuedCreate(sent, null), null)

  /* an edit landed inside the request: the entry stays, and the replay of it
   * is a patch carrying the newest words rather than a create the library
   * would answer with the stored copy */
  const newer = queuedCreate(annotation('a', 100, { note: 'second' }), true)
  assert.equal(newerQueuedCreate(sent, newer), newer)
  /* the capture travels with the patch: it is what lets the library refuse an
   * older copy instead of overwriting a device that edited later (ADR-0078) */
  assert.deepEqual(queuedCreatePatch(newer), { note: 'second', color: 'moss', updatedAt: 100 })
})
