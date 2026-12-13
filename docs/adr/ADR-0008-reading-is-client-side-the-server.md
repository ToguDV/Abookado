# ADR-0008 — Reading is client-side; the server only serves bytes

**Status** Accepted · 2026-11-29

**Context.** A 1-core, 2 GB VPS cannot afford server-side pagination, EPUB extraction or thumbnail
generation in the request path.

**Decision.** The browser parses, paginates and renders. The server stores files, keeps SQLite and
answers HTTP.

**Consequences.** Per-book open times are 374–876 ms locally even for 89 MB PDFs. The trade-off is
paid on the wire, not on the CPU: opening fetches the whole file (see ADR-0014). Server-side
extraction was rejected because it also freezes the sanitisation strategy at import time.
