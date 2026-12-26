# CAD: Cadence
The gateway. Written: MOT-0001 Echo, CAD-0002 walking skeleton. Cadence's rules are Counterpoint's (CTR-0004, D-24); Cadence is a TypeScript Worker.
Written 2026-12-07 (after FER):
- CAD-0003 Cadence as OAuth resource server: OAuthResourceServer, protected resource metadata, audience check, TokenAuthority backed by Fermata (merges with FER-0004).
- CAD-0004 Per-Grant rate limiting (OQ-05) and last-used recording.
- CAD-0005 First production deploy of the MCP endpoint on the production host: Stephen approves the production environment in the deploy workflow after staging's live checks pass (D-47).

## Motif registry (D-60, D-61)
Written: CAD-0006 registry Durable Object and scheduled probe, CAD-0007 registry on the call path (circuit breaker, fail fast, one failing manifest skips one Motif), CAD-0008 Motif status as Cadence's own Tool, and the Owner's Disable and Enable from the command line, CAD-0009 Cadence serves Motif views (MCP Apps, D-62, D-63; parked, D-434). The rules are CTR-0007 (health) and CTR-0008 (views). Order: CTR-0007, then CAD-0006, CAD-0007, CAD-0008; CTR-0008 then CAD-0009. All come after CAD-0002; CAD-0008 also waits for CAD-0003, CTR-0005, CTR-0008 and FER-0009 (Scopes, the command-line path), and from its second PR on for CTR-0011's PR 3, which edits the same Cadence files; CAD-0009 waits for CAD-0007.
Planned: an Owner alert when a Motif goes Offline (FU-061).

## Staging before Fermata (D-140)
Written 2026-12-07: CAD-0010 staging sign-in through Access, so the Owner's agent reaches Echo on staging after CAD-0002; deleted again by CAD-0003.

## Composed views (D-381 to D-386)
Written 2026-12-19: CAD-0011 Cadence's page read, Panel reads for Overture under the public Viewer's Scope set, each on its own deadline. It replaces FUG-0012's read-only reader. After CTR-0009 and CAD-0007. Reading `cadence.motifs` through it for the status page is OVT-0012's, after CAD-0008.

Written 2026-12-20: CAD-0012 Cadence passes MCP elicitation through (FU-090's Cadence half): the client capability read, the pass-through and the retried call routed back to the same Motif with fresh claims, after a first HUMAN check that Claude Code completes the round trip. After CAD-0007 and CTR-0010. Repertoire's Approval (REP-0005) needs it first; Antiphon's and Fugue's confirmations (FU-765, FU-771) follow.

Written 2026-12-22: CAD-0013 a write that runs past Cadence's wait finishes, and the client is told to check before trying again. After CAD-0012.

Written 2026-12-23: CAD-0015 the Owner switches a Motif from a page, with a fresh code (FU-065). After CAD-0008, and after FER-0013 and CAD-0014, which are planned in #509.

Written 2026-12-23: CAD-0014 Cadence's Owner page calls, a closed list of Tools the Owner's own pages may use, reads and writes, for the session Fermata issues (FER-0013). After FER-0013 and CTR-0011. Repertoire's review (REP-0015) is the first user.

Written 2026-12-26: CAD-0016 Cadence lists and calls the added Motifs behind Segue, each with its own state in the registry (D-460, epic KIT phase 3). After FER-0023 and KIT-0011.
