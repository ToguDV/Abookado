# ADR-0011 — Single-user authentication, no registration

**Status** Accepted · 2026-11-29

**Context.** "Sign in with my credentials" for a library of one. A users table, password reset,
email verification and roles would be pure surface area.

**Decision.** One credential, verified against a hash, session in an `httpOnly` cookie. No
registration, no roles, no password reset flow.

**Consequences.** The login is a door for exposing the site to the internet, not an identity
system. If the library is ever shared, this is the decision that must be superseded first — the
data model already assumes a single owner (`book.added_at`, no `owner_id`).
