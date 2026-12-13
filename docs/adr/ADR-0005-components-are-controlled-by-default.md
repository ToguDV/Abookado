# ADR-0005 — Components are controlled by default

**Status** Accepted · 2026-11-29

**Context.** Half the kit kept its own `useState` for the value, which makes a component unusable
inside a form or a persisted flow.

**Decision.** Internal state only for ephemeral UI (open/closed, focus, hover). `useControllableState`
provides the two modes: pass `value` and it is controlled, omit it and it keeps its own state.

**Consequences.** Two specimens currently violate it (`SearchField`, `UploadRow` demos) and are
expected to be fixed when touched. Every new value-bearing component must accept `value` +
`onChange`.
