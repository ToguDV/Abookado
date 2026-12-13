# ADR-0074 — A commit is fsynced, and a backup is a snapshot, not a tar of a live WAL

**Status** Accepted · 2026-12-12

**Context.** Three defects came out of the same blind spot: nothing recorded how the database
survives a crash, or how it is copied. `openDatabase` ran
`journal_mode = WAL` beside `synchronous = NORMAL`, and nothing in `docs/*` or the README said so:
the README's file list mentioned "WAL, foreign keys" and stopped there. Under that pair SQLite
does not fsync the log at commit, so a commit is durable against a process death and not against a
host reboot or a power cut — the writes since the last automatic checkpoint are simply gone, which
can be an evening's position, four highlights, or a `book` row whose content-addressed blob stays on
disk as an orphan nothing sweeps.

The clients spend that guarantee. Android deletes a queued create the moment the API answers 2xx
(`mobile/lib/offline/sync.ts`, `onCreateSent`), and the web reader treats `200` on a progress write
as stored. A lost commit is therefore lost on both sides with nothing to notice on reconnect: no
queue entry, no error, no row.

The third defect was the recovery story itself. The only documented backup was
`tar czf ... -C /data .` over the running volume, which walks `library.db`, `library.db-wal` and
`library.db-shm` at three different instants while the reader and the phone keep committing. A
restore whose WAL salts do not match the file it was archiving is treated as stale and discarded by
SQLite: the tarball looks fine and the tail of the writes is gone, silently, at restore time.

**Decision.**

- **`synchronous = FULL`, WAL kept.** One fsync per write transaction is affordable here: the
  owner is one person, progress is debounced 900 ms, and the box is a single-core VPS. WAL still
  buys what it was chosen for — readers never block the writer. The pragmas are pinned by
  `server/db.test.ts` so the level cannot drift back in silence.
- **Shutdown folds the log back.** `closeDatabase` runs `wal_checkpoint(TRUNCATE)` before closing
  (skipped for `:memory:`, which has no log), so a stopped server leaves one complete
  `library.db` and nothing to replay for the next boot. The test holds a second connection open
  across the close: SQLite folds the log back itself when the *last* connection goes, so without
  that reader the test would pass on a bare `close()` and the checkpoint could be deleted unnoticed.
- **A backup is a snapshot of the database plus the frozen files.** The README takes the database
  through SQLite's online backup API (`better-sqlite3`'s `db.backup`, already in the image) while
  the API keeps serving, then tars that file with `books/` and `covers/` — content-addressed and
  never rewritten in place, so they can be walked while the snapshot stands still. Stopping the
  container and copying the three paths is the other safe shape, and it is complete only because
  that stop was clean: a container that was killed or whose host lost power leaves its `-wal`
  beside `library.db`, so it has to be started and stopped cleanly (which replays and folds that
  log) before anything is copied. A restore is verified by reading the archive back: `gzip -t`
  over the whole stream first (a transfer that stopped early fails there), then `pragma
  integrity_check` on the database the tarball carries. The live database is never the thing
  measured, or the check could not fail on a bad archive.

**Consequences.**

- A write the API acknowledged survives a power cut: the phone's copy is gone only after a commit
  that is on disk. The cost is one fsync per write transaction, measurable on the import path and
  invisible on progress writes (about one a second at worst, already debounced).
- WAL files no longer accumulate across restarts, and a `library.db` copied from a stopped
  container is whole. A tar taken while the server runs is still not a backup: it reads a file and
  its log at different instants, and the README now says why instead of recommending it.
- The recipe stays inside the shipped image: no `sqlite3` CLI, no second container, no dependency.
- Nothing in the client's sync contract changes; finding 2's alternative (a server-side
  confirmation so the phone could keep its copy until it can re-derive the write) is unnecessary
  once the commit is durable.
