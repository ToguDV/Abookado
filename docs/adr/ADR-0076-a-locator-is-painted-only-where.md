# ADR-0076 — A locator is painted only where its context is unique

**Status** Accepted · 2026-12-11 · amends ADR-0072's locator-matching half

**Context.** ADR-0072 promised that a locator annotation is painted by finding its selected text
"with `before`/`after` as context" and that a row is "never painted on the wrong sentence".
The implementation delivered neither: `locateTextRange` read `before`, concatenated it with the
highlight, and took `indexOf`'s *first* hit; `after` was declared on the type and never read. A
locator is only as precise as the text is rare, and prose is not rare: a refrain, a repeated
dialogue line, two identical list items in one XHTML file, or a fixture that rotates four
sentences all put the first occurrence somewhere other than the passage the owner marked. In
practice the phone's `before` is a slice capped at 200 characters and may be dropped entirely by
`serializeLocator` when the JSON would pass the route's ceiling, so the fallback — the bare
highlight — is the common case, not the edge one.

The consequence was quiet and destructive. The derived CFI is cached per annotation id, so the
row was painted on the wrong sentence for the whole session and *go to* landed there; the owner
would edit or delete a passage the row did not mean, with nothing on screen to say the mapping
was a guess.

**Decision.**

- **A locator is placed by its context or not at all.** Candidates are every occurrence of the
  normalized highlight in the section's text. The tightest context the locator carries decides:
  `before`+`after`, then `before`, then `after`. Exactly one surviving candidate is the passage;
  more than one means the context did not choose, and a tie in the tightest matching tier is not
  loosened — loosening only adds candidates.
- **No context is no answer for a repeated phrase.** With neither `before` nor `after`, only a
  highlight that occurs once in the section is painted. A repeated one returns `null`: the row is
  listed, labelled *From Android*, and *go to* falls back to `locations.totalProgression` and then
  to the chapter href, exactly as ADR-0072 says a row that cannot be placed behaves.
- **The seam belongs to neither string.** `before` and `after` are normalized apart from the
  document, so the whitespace the document has between a context and the passage is dropped from
  the context's edge. Each comparison tolerates that single space — nothing else; a normalized
  match elsewhere is still a match.

**Consequences.**

- A locator whose text repeats and whose context cannot pick one is listed and unpainted. That is
  a visible regression in coverage for a row the phone stored with no context, and it is the
  honest half of the trade: an unpainted row is recoverable (the panel still reads, jumps by
  fraction and lets the owner edit or delete it), a wrong paint is not — it invites an edit to
  somebody else's sentence.
- Nothing is written to the server: the CFI is still derived in memory, so a book edited outside
  the library falls back to the fraction instead of carrying a stale mapping.
- `e2e/app.spec.ts` extends the locator scenario: a row whose context names paragraph 37 of the
  fixture lands there (the first hit of its sentence is the opening paragraph), and a row whose
  phrase repeats with no context lands on its `totalProgression`, not on the first hit. Painting
  itself is not observable from the page — the engine holds a closed shadow root — so the
  readout after *go to* is what proves which occurrence the derived CFI named.
