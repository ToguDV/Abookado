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
 * The store is a parameter (`QueueStore`), not an import: every call this file
 * makes to it is a row statement, so a suite can hand it a fake and pin the
 * order of the pass — which queue is counted when, and what an answer writes.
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
import type { ReaderAnnotation, UpdateAnnotationRequest } from '../../../shared/reader.ts'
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
  type QueuedCreate,
  type QueueSender,
} from './queue.ts'
import type * as Store from './store.ts'

/** The rows a pass reads and writes; `store.ts` in the app, a fake in a suite. */
export type QueueStore = {
  listQueuedProgress: typeof Store.listQueuedProgress
  getQueuedProgress: typeof Store.getQueuedProgress
  deleteQueuedProgress: typeof Store.deleteQueuedProgress
  putPosition: typeof Store.putPosition
  listQueuedCreates: typeof Store.listQueuedCreates
  getQueuedCreate: typeof Store.getQueuedCreate
  deleteQueuedCreate: typeof Store.deleteQueuedCreate
  listQueuedDeletes: typeof Store.listQueuedDeletes
  deleteQueuedDelete: typeof Store.deleteQueuedDelete
  commitAnnotationSent: typeof Store.commitAnnotationSent
  commitAnnotationLive: typeof Store.commitAnnotationLive
  commitAnnotationGone: typeof Store.commitAnnotationGone
  commitAnnotationRemoved: typeof Store.commitAnnotationRemoved
  countQueues: typeof Store.countQueues
}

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

/**
 * The patch a lost create answer still owes: the words this phone queued
 * against the row the library answered with.
 *
 * A create whose request reached the library and whose answer never came back
 * (a request timeout, a process killed inside it) leaves the entry a create
 * while the row is live on the library; the next replay is a POST of a live id,
 * which `server/reader/repository.ts` answers with the stored — older — copy
 * and updates nothing. Read as "nothing changed", the owner's edit made
 * meanwhile is deleted with the entry and covered by that copy (ADR-0073).
 *
 * `null` when the queued copy is not newer than the row the answer carries: the
 * create was stored as sent, so it costs one call, not two — the server's own
 * note normalisation included. The patch carries the edit's capture, so the
 * library's forward-only rule decides between this phone and a device that
 * edited later, instead of last-write-wins.
 */
function createPatchFromAnswer(
  queued: QueuedCreate,
  stored: ReaderAnnotation,
): UpdateAnnotationRequest | null {
  /* `stored.capturedAt` is the capture of the write that produced the row the
   * library answered with — this create, or another device's later edit. A
   * queued copy that is not strictly newer is either the same row (the server
   * trimmed the note, and the difference is its own normalisation) or content
   * another device captured later, which must win (ADR-0040, ADR-0078). Only a
   * copy this owner captured after that row is an edit still owed. */
  if (queued.annotation.updatedAt <= (stored.capturedAt ?? 0)) return null

  const patch: UpdateAnnotationRequest = { updatedAt: queued.annotation.updatedAt }
  const note = queued.annotation.note ?? ''
  /* `null` and an empty note are both the cleared one on the wire */
  if (note !== (stored.note ?? '')) patch.note = note
  if (queued.annotation.color !== stored.color) patch.color = queued.annotation.color
  /* the capture alone is not an edit: the row already carries it */
  return Object.keys(patch).length > 1 ? patch : null
}

function senderFor(api: ApiClient): QueueSender {
  return {
    saveProgress: (bookId, progress) => api.saveProgress(bookId, progress),
    createAnnotation: (bookId, annotation) => api.createAnnotation(bookId, annotation),
    /* the row that stands, whether the patch landed or was refused: the port
     * speaks annotations, and the answer's `applied` is for the screen */
    updateAnnotation: (bookId, annotationId, patch) =>
      api.updateAnnotation(bookId, annotationId, patch).then((answer) => answer.annotation),
    deleteAnnotation: (bookId, annotationId, deletedAt) =>
      api.deleteAnnotation(bookId, annotationId, { deletedAt }),
  }
}

export async function flushQueuedProgress(
  queues: QueueStore,
  db: SQLiteDatabase,
  api: ApiClient,
  options: FlushOptions = CURRENT_STORE,
): Promise<ProgressFlushResult> {
  const entries = await queues.listQueuedProgress(db)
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
      const stillQueued = await queues.getQueuedProgress(db, entry.bookId)
      const supersededLocally =
        stillQueued !== null && stillQueued.capture > entry.capture
      if (!supersededLocally) {
        /* The row the library answered with is exposed under the capture it was
         * written with, so the next open compares like for like. */
        const capture = captureOfProgress(stored)
        await queues.putPosition(db, { ...stored, updatedAt: capture }, capture)
      }
      await queues.deleteQueuedProgress(db, entry.bookId, entry.capture)
    },
    onDropped: async (entry) => {
      if (!isCurrent(options)) return
      await queues.deleteQueuedProgress(db, entry.bookId, entry.capture)
    },
  })
}

export async function flushQueuedAnnotations(
  queues: QueueStore,
  db: SQLiteDatabase,
  api: ApiClient,
  options: FlushOptions = CURRENT_STORE,
): Promise<AnnotationFlushResult> {
  const creates = await queues.listQueuedCreates(db)
  const deletes = await queues.listQueuedDeletes(db)
  if (creates.length === 0 && deletes.length === 0) {
    return emptyAnnotationFlushResult()
  }

  return flushAnnotationQueue(creates, deletes, senderFor(api), {
    onCreateSent: async (entry, stored) => {
      if (!isCurrent(options)) return
      /* The queue entry is the owner's newest word. A change that landed while
       * the request was in flight is sent as the difference it is: replaying
       * the create would answer with the older copy and leave the new text on
       * this phone, unsent and unmarked (ADR-0073). */
      const queued = await queues.getQueuedCreate(db, entry.id)
      /* A create whose answer was lost left a live row on the library and a
       * create in this queue: the entry was never marked live, because the
       * only place that does it is this hook. Its answer is therefore the
       * *stored* copy, not the row that was sent, and the difference against
       * the queued entry is the patch still owed — the edit the owner made
       * meanwhile exists nowhere else (ADR-0073). */
      const patch =
        createPatchFromQueue(entry, queued) ??
        (queued === null ? null : createPatchFromAnswer(queued, stored))
      if (patch === null) {
        /* no newer copy: this answer settles the entry */
        await queues.commitAnnotationSent(db, entry, stored)
        return
      }
      /* The library holds the row now, so the entry becomes a patch *before*
       * the patch is attempted: if it fails, the next pass must replay it as
       * a patch, never as a create — a create of a live id answers with the
       * stored copy and would drop the newer text for good (ADR-0073). */
      const newer = queued ?? entry
      await queues.commitAnnotationLive(db, newer)
      const answer = await api.updateAnnotation(entry.bookId, entry.id, patch)
      await queues.commitAnnotationSent(db, newer, answer.annotation)
    },
    onCreateSuperseded: async (entry) => {
      /* a newer tombstone owns this id: the local row goes with the entry */
      if (!isCurrent(options)) return
      await queues.commitAnnotationGone(db, entry)
    },
    onCreateDropped: async (entry) => {
      /* The library refused it for good, so there is nothing left to send —
       * but the row and its note exist nowhere else, so they stay on this
       * phone marked unsent and the pass reports the refusal (ADR-0073). */
      if (!isCurrent(options)) return
      await queues.deleteQueuedCreate(db, entry.id)
    },
    onDeleteAcknowledged: async (entry) => {
      if (!isCurrent(options)) return
      await queues.commitAnnotationRemoved(db, entry)
    },
    onDeleteRefused: async (entry) => {
      /* the entry is spent, but the library still holds the row: if this
       * flush just created it, `onCreateSent` already stored it back */
      if (!isCurrent(options)) return
      await queues.deleteQueuedDelete(db, entry.bookId, entry.id)
    },
  })
}

/** Progress, then annotations; a `401` anywhere stops the rest. */
export async function flushAllQueues(
  queues: QueueStore,
  db: SQLiteDatabase,
  api: ApiClient,
  options: FlushOptions = CURRENT_STORE,
): Promise<FlushAllResult> {
  const progress = await flushQueuedProgress(queues, db, api, options)
  if (progress.unauthorized) {
    const counts = await queues.countQueues(db)
    return {
      progress,
      annotations: { ...emptyAnnotationFlushResult(), unauthorized: true },
      unauthorized: true,
      pending: counts.creates + counts.deletes + counts.progress,
    }
  }
  const annotations = await flushQueuedAnnotations(queues, db, api, options)
  /* Counted after both passes: the depth a caller reports is what the queues
   * still hold once the annotations have been drained, not what they held
   * before the pass began. */
  const counts = await queues.countQueues(db)
  return {
    progress,
    annotations,
    unauthorized: annotations.unauthorized,
    pending: counts.creates + counts.deletes + counts.progress,
  }
}
