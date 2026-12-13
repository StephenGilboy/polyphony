---
group: "2026-12-07 Access policy (CTR-0005)"
---

### D-196 A Tool that needs a Scope outside the Public scope set answers as unknown to a token without that Scope [PROPOSED 2026-12-07; settles FU-063; amends CTR-0004's call rule and CAD-0002's 403]
- When a token calls a Tool whose required Scope it doesn't hold: if that Scope is in the Public scope set, the refusal stays `ScopeNotGranted` naming it (Cadence answers 403 `insufficient_scope`, and the client may step up as the MCP authorization spec describes); otherwise the refusal is `UnknownTool`, exactly as for a Tool no bound Motif lists, whoever the Subject is, the Owner included.
- The rule is in Counterpoint's `claims_for_call` (and so in every later check built on it) and in the Motif-side `authorize_call` on verified claims, so Cadence and a Motif answer alike; never in TypeScript (D-24).
*Why:* `tools/list` already hides a Private Tool from a token without its Scope; a call that answers differently would tell a stranger that a private Tool or private Motif exists, and a private Motif's names may not be in the public repo. Step-up for a Private scope is never automatic anyway: it needs the Owner's TOTP code (D-34), so the Owner reconnects deliberately.
*Alternatives:* keep `ScopeNotGranted` for every Scope (an existence oracle for private Tools); hide only from Subjects that aren't the Owner (needs the Owner's identity on the call path for a hint the Owner doesn't need).
