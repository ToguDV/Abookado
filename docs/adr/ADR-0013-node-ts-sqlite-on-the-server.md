# ADR-0013 — Node/TS + SQLite on the server

**Status** Accepted · 2026-11-29

**Context.** The VPS has 1 core and 2 GB. The client is TypeScript. The data is a catalogue plus a
few hundred MB of files — relational, small, single-user.

**Decision.** Node with TypeScript, `better-sqlite3` (synchronous, in-process), one process behind a
reverse proxy.

**Consequences.** One language and shared types between client and server; ~60–100 MB RSS, which
leaves room for the OS page cache that makes SQLite fast. Go would use less memory (~15–30 MB) and
is the fallback if RAM ever becomes the binding constraint; Python was rejected as the most
memory-hungry and the most deployment friction. Postgres was rejected: a second daemon on a 2 GB
box to serve one user.
