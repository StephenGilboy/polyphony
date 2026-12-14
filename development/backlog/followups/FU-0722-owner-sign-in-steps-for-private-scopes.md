---
id: FU-722
picked_up_by: "fix(FU-722)"
status: "closed: fix(FU-722)"
---

The Owner's first Tonic edit on staging (2026-12-14) worked end to end, but three things were missing from the docs: (1) a client must name Private scopes (`oauth.scopes` in Claude Code), since Cadence's metadata lists Public scopes only (D-195); `claude mcp login <server>` once is safer than `/mcp` "Re-authenticate", and only a new session sees the new Tools; (2) the sign-in page looks the same when a link is held back (the per-address and per-network limits, and the Owner's unused-link cap, D-331); (3) production keeps its own Profile, so it is drafted and published again after launch. Fix: `development/runbooks/owner-sign-in.md`, linked from staging-access.md and self-hosting.md. A command that shows staging's derived authenticator secret was dropped: the Owner chose (2026-12-14) that Fermata owns authenticator re-enrolment after launch.
