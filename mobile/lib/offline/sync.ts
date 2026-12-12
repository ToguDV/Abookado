/*
 * Replaying the queues against the library, one entry at a time.
 *
 * The decisions live in `queue.ts`; this file wires them to the rows: every
 * verdict is written back as it happens, so a flush interrupted mid-pass
 * still keeps the entries it already settled. Progress goes first and
 * annotations after, as the web provider did, and a `401` in either stops
 * the whole flush — the session provider owns the dead credential and the
 * queues simply wait for the next sign-in.
 *
 * A position the library refused (`applied: false`) still lands here: the
 * stored row is the library's answer whether or not the capture won, and
 * this device must not keep reopening where it lost.
 *
 * A pass carries the store's generation (`reset` moves it when the address
 * changes) and writes nothing once it no longer matches: the rows an answer
 * would store belong to the library being left (ADR-0073).
 */
import type { SQLiteDatabase } from 'expo-sqlite'
import type { ApiClient } from '../api.ts'
import {
  captureOfProgress,
  createPatchFromQueue,
  emptyAnnotationFlushResult,
  flushAnnotationQueue,
  flushProgressQueue,
  isSameStoreGeneration,
  type AnnotationFlushResult,
  type ProgressFlushResult,
  type QueueSender,
} from './queue.ts'
import * as store from './store.ts'

export type FlushAllResult = {
  progress: ProgressFlushResult
  annotations: AnnotationFlushResult
  unauthorized: boolean
  /** What is still queued after the pass, so a caller can say so out loud. */
  pending: number
}

/** Where a pass stands relative to the store it is writing into. */
export type FlushOptions = {
  /** The store's generation when the pass started. */
  generation: number
  /** The store's generation now; `reset` moves it. */
  currentGeneration(): number
}

/** A pass with nowhere to go stale: the suites and a store that never resets. */
const CURRENT_STORE: FlushOptions = { generation: 0, currentGeneration: () => 0 }

const EMPTY_PROGRESS: ProgressFlushResult = { sent: 0, dropped: [], unauthorized: false }

function isCurrent(options: FlushOptions): boolean {
  return isSameStoreGeneration(options.generation, options.currentGeneration())
}

function senderFor(api: ApiClient): QueueSender {
  return {
    saveProgress: (bookId, progress) => api.saveProgress(bookId, progress),
    createAnnotation: (bookId, annotation) => api.createAnnotation(bookId, annotation),
    deleteAnnotation: (bookId, annotationId, deletedAt) =>
      api.deleteAnnotation(bookId, annotationId, { deletedAt }),
  }
}

export async function flushQueuedProgress(
  db: SQLiteDatabase,
  api: ApiClient,
  options: FlushOptions = CURRENT_STORE,
): Promise<ProgressFlushResult> {
  const entries = await store.listQueuedProgress(db)
  if (entries.length === 0) return { ...EMPTY_PROGRESS }

  return flushProgressQueue(entries, senderFor(api), {
    onSent: async (entry, stored) => {
      /* the store was emptied under this answer: its row belongs to the
       * library being left, not to book `entry.bookId` of the new one */
      if (!isCurrent(options)) return
      /* A newer capture queued while this one was in flight keeps its place
       * and its position; this write is only stored when nothing newer is
       * already waiting, and the queue entry is removed by capture so the
       * newer entry can never be deleted by an older flush. */
      const stillQueued = await store.getQueuedProgress(db, entry.bookId)
      const supersededLocally =
        stillQueued !== null && stillQueued.capture > entry.capture
      if (!supersededLocally) {
        /* The row the library answered with is exposed under the capture it was
         * written with, so the next open compares like for like. */
        const capture = captureOfProgress(stored)
        await store.putPosition(db, { ...stored, updatedAt: capture }, capture)
      }
      await store.deleteQueuedProgress(db, entry.bookId, entry.capture)
    },
    onDropped: async (entry) => {
      if (!isCurrent(options)) return
      await store.deleteQueuedProgress(db, entry.bookId, entry.capture)
    },
  })
}

export async function flushQueuedAnnotations(
  db: SQLiteDatabase,
  api: ApiClient,
  options: FlushOptions = CURRENT_STORE,
): Promise<AnnotationFlushResult> {
  const creates = await store.listQueuedCreates(db)
  const deletes = await store.listQueuedDeletes(db)
  if (creates.length === 0 && deletes.length === 0) {
    return emptyAnnotationFlushResult()
  }

  return flushAnnotationQueue(creates, deletes, senderFor(api), {
    onCreateSent: async (entry, stored) => {
      if (!isCurrent(options)) return
      /* The queue entry is the owner's newest word. A change that landed while
       * the POST was in flight is sent as the difference it is: replaying the
       * create would answer with the older copy and leave the new text on this
       * phone, unsent and unmarked (ADR-0073). */
      const queued = await store.getQueuedCreate(db, entry.id)
      const patch = createPatchFromQueue(entry, queued)
      const answer =
        patch === null ? stored : await api.updateAnnotation(entry.bookId, entry.id, patch)
      /* the snapshot this answer settles is the one the patch was read from */
      await store.commitAnnotationSent(db, queued ?? entry, answer)
    },
    onCreateSuperseded: async (entry) => {
      /* a newer tombstone owns this id: the local row goes with the entry */
      if (!isCurrent(options)) return
      await store.commitAnnotationGone(db, entry)
    },
    onCreateDropped: async (entry) => {
      /* The library refused it for good, so there is nothing left to send —
       * but the row and its note exist nowhere else, so they stay on this
       * phone marked unsent and the pass reports the refusal (ADR-0073). */
      if (!isCurrent(options)) return
      await store.deleteQueuedCreate(db, entry.id)
    },
    onDeleteAcknowledged: async (entry) => {
      if (!isCurrent(options)) return
      await store.commitAnnotationRemoved(db, entry)
    },
    onDeleteRefused: async (entry) => {
      /* the entry is spent, but the library still holds the row: if this
       * flush just created it, `onCreateSent` already stored it back */
      if (!isCurrent(options)) return
      await store.deleteQueuedDelete(db, entry.bookId, entry.id)
    },
  })
}

/** Progress, then annotations; a `401` anywhere stops the rest. */
export async function flushAllQueues(
  db: SQLiteDatabase,
  api: ApiClient,
  options: FlushOptions = CURRENT_STORE,
): Promise<FlushAllResult> {
  const progress = await flushQueuedProgress(db, api, options)
  const counts = await store.countQueues(db)
  const pending = counts.creates + counts.deletes + counts.progress
  if (progress.unauthorized) {
    return {
      progress,
      annotations: { ...emptyAnnotationFlushResult(), unauthorized: true },
      unauthorized: true,
      pending,
    }
  }
  const annotations = await flushQueuedAnnotations(db, api, options)
  return { progress, annotations, unauthorized: annotations.unauthorized, pending }
}
