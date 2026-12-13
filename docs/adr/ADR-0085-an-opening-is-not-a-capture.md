# ADR-0085 — An opening is not a capture, and the rule is a tolerance, not a key

**Status** Accepted · 2026-12-15 · amends ADR-0072

**Context.** ADR-0072 promises that opening a book writes nothing, and the phone kept that promise
with three refs and a timer: a `publicationReady` gate, a set of opening keys, a `lastWrittenKey`
seeded from the positions entry handed to `goTo`, and `armProgressAfterOpen`
(`mobile/reader/ReaderScreen.tsx`), which set `progressArmedRef` 1.2 s after the publication
reported ready. Three holes survived it, all in that rule.

First, **the landing was recognised by key equality.** `goTo` was handed a `Locator` out of the
publication's positions list, and the engine reports *its own* locator for where it landed:
Readium picks that number with `ceil(progression * (n - 1))`
(`EpubNavigatorFragment.notifyCurrentLocation`), so a jump to the last page of a resource comes
back as the neighbouring position. The key then never matched, the timer armed the open, and the
report was written as a fresh capture stamped `Date.now()` — which outranks the other device's row
on the server's forward-only capture guard (`server/reader/repository.ts`), the exact loss
ADR-0072 exists to prevent.

Second, **arming wrote.** The deadline armed the open and the current event fell through to the
write path, so a settle that arrived after 1.2 s was stored as the owner's capture. A timeout is a
second clock nothing consulted: it could arm between two reports, and the report after it was
indistinguishable from a page turn.

Third, **no positions meant no resume target.** `resumeTargetFor` answers `undefined` for an empty
positions list, so the publication opened at its start, and the second distinct key the engine
emitted was written — the book's start, stamped now. "Is any of this a move?" was answered by
exact key, so it could only answer for the keys it had already seen.

**Decision.**

- **One pure decision: `openingVerdict(state, mark, clock)` in `mobile/reader/readerLogic.ts`.**
  The state is `{ ready, armed, openingKeys, resumeTarget, resumeOf, lastWrittenKey, startKey }`,
  the mark is the reported locator's `{ key, href, position, totalProgression }`
  (`markForLocator`), the clock is `{ now, deadline }`. The answer is
  `{ reason, arm, remember, write }`, and **only `write` creates a capture**: `arm` accepts moves
  from here on, `remember` records the key as the place accounted for. `ReaderScreen` applies the
  three and nothing else, so no branch of its own can write where the rules said not to.
- **The resume landing is a place, not a key.** `sameOpeningPlace` matches the target and the
  report by equal key, or by the same resource and a `locations.position` within one, or by a
  `locations.totalProgression` within one position's share (`1 / resumeOf`) — the whole-book scale
  needs no resource, which is what catches a neighbour across a chapter edge. `resumeOf` is the
  positions count the state carries for exactly this. A locator carrying neither number (a
  selection-shaped mark) is compared by key and never throws.
- **Nothing writes before the publication is ready, or while the open is still waiting.**
  Before `ready` every report is the engine laying the book out; after it, a key the opening
  emitted is the engine settling again; and while the clock is inside `[openedAt, deadline)` a
  report that is not the landing is the engine's own. All three answer `opening`: no arm, no
  write, and the caller adds the key to `openingKeys`, so a late repeat of it is caught as one.
- **Arming never writes.** The report that ends the wait — the resume landed (`resumed`) or the
  deadline gave up on it (`armed`) — arms the open, records the place, and writes nothing. The
  owner's capture is the next place reported, which is why a settle after 1.2 s can no longer be
  mistaken for a page turn.
- **The book's start is never a capture before the first write.** With positions, the
  publication's first position is the start key and an opening key; without them `startKey` is the
  first key the engine reports. While nothing is accounted for (`lastWrittenKey === null`) a
  report of that key answers `opening`, so the start is not dated as the owner's newest position.
- **A repeat is not a move.** A report of the place already accounted for is `repeat`: a reflow, a
  settings change or the engine re-reporting its settle never bumps the capture time.
- **The deadline is read per report, not by a timer.** `PROGRESS_ARM_DELAY_MS` stays the window's
  length and `openDeadlineRef` holds the moment; `armProgressAfterOpen`, its `setTimeout` and the
  refs it wrote are gone. A clock with no callback cannot arm anything between two reports.

**Rejected.**

- **Arm on the first differing key.** It is the rule the old code had, and it writes the settle:
  the engine reports the start, then the place it actually opened at, and *differing* is true of
  both.
- **Write on every relocate and let the server sort it out.** The server orders captures
  forward-only, so a settle stamped `Date.now()` wins over the other device's row by being later,
  not by being right. The guard is a tie-breaker; it cannot tell a move from a settle, and giving
  it that job moves a reading-position decision into SQL.
- **Keep the timer and let it flip a switch.** A timeout that sets `armed` is a state change with
  no report behind it: the next report has to guess whether it is the settle or a turn, and the
  guess is exactly the hole above. A deadline the decision reads is the same information without
  the guess.
- **Widen the key instead of comparing places.** A key of `resource + position` is the same
  equality one level down; the report's position is the field that is already off by one, so the
  tolerance has to be on the number, not on its spelling.
- **Trust `totalProgression` alone.** It is a whole-book number and a report one position away can
  cross a chapter edge, so it needs no resource — but it is absent from a selection locator, and
  the position clause is what places that one.

**Consequences.**

- An open writes nothing, whatever the engine reports while it settles and however late its
  landing arrives. Progress begins at the first place the owner moves to after that, and a resume
  whose report names the neighbouring position arms the open instead of capturing the
  neighbourhood.
- What the phone writes stays comparable with the other device's row: a settle is never stamped
  with a newer capture time, so the server's forward-only guard keeps ordering real moves.
- `mobile/test/reader.test.ts` pins the six, under `/* ---- the open -- */`: a report one position
  away from the resume target on the same resource and one across a chapter edge both answer
  `resumed` without writing; an equal key does the same; the deadline's report — with `armed` set
  by a timer that no longer exists and with the clock alone — answers `armed`, arms and writes
  nothing; after arming a new place is a capture and the place accounted for is a repeat; with no
  resume target, two distinct keys at open are not captures and the start key is still not one
  long after the deadline; and a selection-shaped mark with no `position`/`totalProgression` does
  not throw, whatever `resumeOf` says.
- `mobile/test/reader.test.ts` and `npm run typecheck:mobile` are the mobile proof; nothing in
  `server/`, `app/` or the offline queue changed, because the bug was in when a position is called
  a capture, not in how one is stored.
- **What is not fixed.** A report after the deadline that is neither a repeat nor an opening key
  is a capture: an engine that settles for the first time *after* the open's window (a slow layout
  on a cold file, a publication whose positions were still computing) still dates that settle. The
  window is 1.2 s and the case is narrower than the three above — the settle has usually been
  reported once already, which makes it a key the caller holds — but it is not closed.
- **What is not fixed: a book with no saved position yet.** Its open has no resume target, so the
  first place reported after the deadline is the one that arms the open, and only the move after
  it is written. The row keeps the book's start for one report longer than the screen shows; the
  alternative — remembering the start as accounted for — is the third hole again.
