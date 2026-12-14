# ADR-0069 — The port is its own field, in both clients' setup

**Status** Accepted · 2026-12-11 · the phone's half retired by ADR-0095

**Context.** Each client asked for one address and parsed a port out of it: `nas:8080` on the
desktop, `192.168.1.10:8080` on the phone. The default was the API's own 8787 for `http` and
443 for `https`, and both clients accepted an explicit port — but only if the owner remembered
where the colon went and typed it inside the address. The setup screens' own hints had to
teach it ("a domain, or an address with a port"), and the field is the first thing a new
install sees. A deployment that publishes the container on 8080 (`LIBRARY_PORT`) or behind a
proxy on 8443 is a normal deployment, not an advanced one, and its port is not an edit of the
owner's domain — it is a second fact. The `host:port` spelling also collided with the shell's
own scheme detection: `nas:8080` parses as the scheme `nas` and the path `8080`, so a
single-label LAN box had to be written with its scheme to be accepted at all.

**Decision.**

- **Two fields, one address.** The setup screens — `desktop/ConnectScreen.tsx` and
  `mobile/screens/SetupScreen.tsx` — ask for **Server address** and **Port**, and compose them
  into the one string their own parser validates. The address field still accepts a port, so
  an existing saved server keeps working: the port field is an override, and on open it is
  prefilled by splitting the saved address.
- **The shape is shared, the scheme is not.** `shared/serverAddress.ts` holds the two pure
  rules, `splitAddress` (a canonical address → host + port) and `composeAddress` (host + port +
  a default scheme → the address to parse). The clients differ only in that default: the phone
  makes a bare host `http` (a LAN box), the shell makes it `https` (a domain) — the difference
  ADR-0049 already records. Nothing else about the two forms may drift.
- **A port in its own field is not the `host:port` ambiguity.** `composeAddress` makes the
  scheme explicit when it appends a port to a scheme-less host, so `nas` + `8080` is
  `https://nas:8080` on the desktop and `http://nas:8080` on the phone. The old "write the
  scheme out for a single-label name" rule is gone from the owner's way: it was a consequence
  of the ambiguity, and the ambiguity no longer exists once the fields are separate.
- **An out-of-range port gets the port's own sentence, not "unreadable address".** `new URL()`
  throws on `:70000` before any rule can say why, so each validator checks the written port
  before parsing: the phone's existing `port` refusal, and a new one on the shell
  (`'A port has to be a number between 1 and 65535.'`). What 8787 means is unchanged: the
  default for a port-less `http` address on the phone, and only that.

**Consequences.**

- Nothing in the wire, the server or the stored formats changed: `desktop.json` and the phone's
  secure store keep one canonical address string, so an install that never touches the port
  field behaves exactly as before.
- The split is lossy for one case only — an `https` address whose written port was 443
  serialises without it, so the port field opens empty and the address decides. That is the
  same address, and it is what the origin parser has always done.
- Both suites carry the round trip (split → compose → the same string) and the refusal:
  `mobile/test/config.test.ts` and `electron/config.test.ts`. The shared module has no suite of
  its own on purpose — each client proves the half it owns, with the scheme it actually uses.
