/*
 * The catalogue prune's SQL, in a module that imports nothing native, so a
 * plain Node test can drive it with a fake transaction and count what every
 * statement binds.
 *
 * The rule is `cataloguePruneIds`'s (`queue.ts`): the newest `CATALOGUE_LIMIT`
 * rows, never a book this phone keeps the bytes of, and — when a complete walk
 * names the ids the library still has — nothing it did not name. This file
 * only reads the two row sets and deletes what the rule names, in batches no
 * statement may outgrow: SQLite's ceiling on bound variables is a build
 * property (999 before 3.32, which Android 12 and below ship), and a prune that
 * fails takes the transaction that was also storing the fetched page with it
 * (ADR-0079).
 */
import { catalogueDeleteBatches, cataloguePruneIds } from './queue.ts'

/**
 * The two calls the prune needs from the transaction it runs in. Structural on
 * purpose: `expo-sqlite`'s `SQLiteDatabase` satisfies it, and so does a fake.
 */
export type PruneExecutor = {
  getAllAsync<Row extends object>(sql: string): Promise<Row[]>
  runAsync(sql: string, params: number[]): Promise<unknown>
}

export async function pruneCatalogue(
  txn: PruneExecutor,
  walkIds?: ReadonlySet<number>,
): Promise<void> {
  const rows = await txn.getAllAsync<{ book_id: number; added_at: number }>(
    'SELECT book_id, added_at FROM catalogue',
  )
  const saved = await txn.getAllAsync<{ book_id: number }>(
    'SELECT book_id FROM saved_book',
  )
  const doomed = cataloguePruneIds({
    rows: rows.map((row) => ({ id: row.book_id, addedAt: row.added_at })),
    savedIds: new Set(saved.map((row) => row.book_id)),
    walkIds,
  })
  for (const batch of catalogueDeleteBatches(doomed)) {
    await txn.runAsync(
      `DELETE FROM catalogue WHERE book_id IN (${batch.map(() => '?').join(', ')})`,
      batch,
    )
  }
}
