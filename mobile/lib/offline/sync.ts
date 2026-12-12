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
 */
import type { SQLiteDatabase } from 'expo-sqlite'
import type { ApiClient } from '../api.ts'
import {
  captureOfProgress,
  flushAnnotationQueue,
  flushProgressQueue,
  type AnnotationFlushResult,
  type ProgressFlushResult,
  type QueueSender,
} from './queue.ts'
import * as store from './store.ts'

export type FlushAllResult = {
  progress: ProgressFlushResult
  annotations: AnnotationFlushResult
  unauthorized: boolean
}

const EMPTY_PROGRESS: ProgressFlushResult = { sent: 0, dropped: [], unauthorized: false }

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
): Promise<ProgressFlushResult> {
  const entries = await store.listQueuedProgress(db)
  if (entries.length === 0) return { ...EMPTY_PROGRESS }

  return flushProgressQueue(entries, senderFor(api), {
    onSent: async (entry, stored) => {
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
      await store.deleteQueuedProgress(db, entry.bookId, entry.capture)
    },
  })
}

export async function flushQueuedAnnotations(
  db: SQLiteDatabase,
  api: ApiClient,
): Promise<AnnotationFlushResult> {
  const creates = await store.listQueuedCreates(db)
  const deletes = await store.listQueuedDeletes(db)
  if (creates.length === 0 && deletes.length === 0) {
    return { sent: 0, deleted: 0, unauthorized: false, dropped: [], refused: [], superseded: [] }
  }

  return flushAnnotationQueue(creates, deletes, senderFor(api), {
    onCreateSent: async (entry, stored) => {
      await store.deleteQueuedCreate(db, entry.id)
      /* Written whole, pending cleared. If a delete for the same id is
       * queued behind this create, the row sits here hidden by that delete
       * until the delete flushes — and visible at once if the library
       * refuses the removal, which is the truth then. */
      await store.putAnnotation(db, stored, false)
    },
    onCreateSuperseded: async (entry) => {
      /* a newer tombstone owns this id: the local row goes with the entry */
      await store.deleteQueuedCreate(db, entry.id)
      await store.deleteAnnotationRow(db, entry.bookId, entry.id)
    },
    onCreateDropped: async (entry) => {
      await store.deleteQueuedCreate(db, entry.id)
      await store.deleteAnnotationRow(db, entry.bookId, entry.id)
    },
    onDeleteAcknowledged: async (entry) => {
      await store.deleteQueuedDelete(db, entry.bookId, entry.id)
      await store.deleteAnnotationRow(db, entry.bookId, entry.id)
    },
    onDeleteRefused: async (entry) => {
      /* the entry is spent, but the library still holds the row: if this
       * flush just created it, `onCreateSent` already stored it back */
      await store.deleteQueuedDelete(db, entry.bookId, entry.id)
    },
  })
}

/** Progress, then annotations; a `401` anywhere stops the rest. */
export async function flushAllQueues(
  db: SQLiteDatabase,
  api: ApiClient,
): Promise<FlushAllResult> {
  const progress = await flushQueuedProgress(db, api)
  if (progress.unauthorized) {
    return {
      progress,
      annotations: { sent: 0, deleted: 0, unauthorized: true, dropped: [], refused: [], superseded: [] },
      unauthorized: true,
    }
  }
  const annotations = await flushQueuedAnnotations(db, api)
  return { progress, annotations, unauthorized: annotations.unauthorized }
}
