# ADR-0070 — A written scheme keeps its own port; only a bare host gets 8787

**Status** Accepted · 2026-12-11 · amends ADR-0049 and ADR-0069's port default

**Context.** The phone's address rules made every port-less `http` address mean the API's own
8787: `192.168.1.10` became `http://192.168.1.10:8787`, which is right, but `http://library.vpn`
became `http://library.vpn:8787` too — and `http://` written out means port 80. Somebody behind
a VPN or a plain proxy who typed the scheme they were actually served on was silently moved to a
port that is not listening there, and the failure looked like a dead server. ADR-0049 gave the
phone an `http` default because a LAN box is what it usually points at; that default is about a
*guess*, and a written scheme is not a guess.

**Decision.**

- **The default port follows the spelling.** `192.168.1.10` (no scheme) is still
  `http://192.168.1.10:8787` — the LAN box behind the router, which is this API. `http://host`
  keeps 80 and `https://host` keeps 443, because the owner said which scheme they are served
  on. A port written anywhere (`host:8080`, `http://host:8080`, or the port field) still wins
  over all of it.
- **The setup screen says so.** Both hints name the rule: the address hint that a bare host
  answers on 8787, the port hint that empty means a bare host gets 8787 while `http://` keeps 80
  and `https://` keeps 443.
- **Nothing else moves.** The desktop shell never had this default (a bare host there is
  `https`, and `https` keeps 443), the stored address is still one canonical origin, and
  `DEFAULT_HTTP_PORT` stays a single constant with a narrower meaning.

**Consequences.**

- A server reached as `http://library.vpn` now works without the owner appending a port that
  the address did not have. The rule costs one condition, not a second code path: `new URL()`
  already treats a written `http:` as port 80 once nothing overrides it.
- An address saved before this change is canonical (`http://192.168.1.10:8787`), so the setup
  screen opens on the same server: the port is there, written, and composing it back is a
  no-op. Clearing that port field is the one place the new rule is visible — an `http://` host
  then means 80, which is the point.
- The test table carries both halves: the bare host on 8787, and `http://` / `https://` on their
  own ports with and without an explicit one.
