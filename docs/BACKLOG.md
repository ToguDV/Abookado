# Backlog

The work that is left, in the order I would do it. `ARCHITECTURE.md` § *Known gaps* says **what** is
missing and why; this file only decides **when**, so an entry cites a gap by number instead of
restating it. `DECISIONS.md` holds the reasons behind what already shipped — nothing below is
decided yet, and an item that changes a decision carries its ADR in the same branch.

How to use it: one item, one branch, one PR (`AGENTS.md`). Take the top item unless something
breaks; the order is a judgement about return, not a promise to finish in sequence. An item is done
when its **Done when** line is green, not when the code is written. Finished items are deleted, not
ticked — git keeps the history, and a backlog that grows a graveyard stops being read.

| # | Item | Size | The one-line reason |
| --- | --- | --- | --- |
| 1 | PDF metadata inside object streams | medium | a real title is reported as missing |
| 3 | Sessions that slide, a throttle that survives a restart | small | a device left open for a week signs in again |
| 4 | Two devices offline on the same book | large | needs a design, not a patch |

Sizes are rough: **small** is one sitting and one PR, **medium** is a branch with tests and a
specimen or two, **large** is an ADR before a line of code. The number is a stable identifier, not
a rank: a finished item deletes its row and its section, and the items below keep their numbers
because ADRs cite them (ADR-0037 cites item 4).

---

## 1. PDF metadata inside object streams

**Why later.** It fails loudly and safely today: the file still imports, the title falls back to the
file name, `needsReview` turns on (gap 4, `server/import/pdf.ts`). Annoying, never destructive.

**Scope.** Decode `ObjStm` and re-run the `/Info` lookup, or read XMP first and treat `/Info` as the
fallback. Keep the current behaviour as the fallback path: a file that still yields nothing must
import, not throw.

**Done when** a compressed-xref fixture imports its real title and author without `needsReview`, and
the uncompressed fixture is unchanged.

## 3. Sessions that slide, a throttle that survives a restart

**Why later.** Both are cheap and both are invisible until they bite: seven days of fixed TTL
(gap 3) and an in-memory throttle that resets on restart, which relaxes the limit rather than
locking anyone out — the safer failure, on purpose (ADR-0017).

**Scope.** Sliding TTL with a write budget (renew at most once a day, so a read stays a read), and a
`throttle` row or table so ten failures per IP survive a restart. Do not add a sliding renewal that
writes on every request: the design goal was one indexed read per protected request.

**Done when** a session used on day eight stays signed in, an idle one still expires, and a restart
mid-throttle keeps answering `429` with `Retry-After`.

## 4. Two devices offline on the same book

**Why last.** It is the one item that cannot be patched into the current model. The capture-time
guard orders one reader's writes (ADR-0023); two readers offline both hold a plausible capture time
and one side loses. That is a merge policy, and a merge policy is a decision before it is code.

**Scope.** Write the ADR first: last-capture-wins is defensible for a position (it is a scalar) and
not for a highlight set (it is a set, and losing one silently is worse than asking). Likely shape:
positions keep the current rule, annotations converge by id with tombstones instead of deletes.

**Done when** an ADR records the policy with its rejected alternatives, and two browsers offline on
the same book converge on one position and one annotation set after both reconnect.

---

## Not on the list, on purpose

- **Extracted covers for PDF and AZW3.** Generating the jacket client-side is the decision, not the
  compromise (ADR-0019, narrowed by ADR-0026). A PDF cover is a rendered page, which means shipping
  a renderer to the import path for a picture the client already draws.
- **Real parsing in the sheet.** Upload progress and `BookPage` are simulated on purpose (ADR-0015).
  The sheet is the visual contract; wiring a parser into `src/` is a review reject.
- **Re-vendoring `foliate-js`.** A procedure, not a feature: `public/vendor/foliate-js/VENDORED.md`
  owns it, including the two `pdf.js` patches and the two precache lists in `public/sw.js`.
- **Golden images for the sheet.** The new spec asserts structure, the keyboard and the theme
  swap; a pixel baseline is still a separate decision (ADR-0035).
- **A router, a state library, a CSS-in-JS runtime.** Out of scope by `AGENTS.md`, and nothing above
  needs one.
