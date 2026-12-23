---
group: "2026-12-23 What waits, and what comes first (CAD-0009)"
---

### D-434 Views inside chat apps wait until a Motif has a good reason for one; Overture's chat won't host them [DECIDED 2026-12-23 by Stephen ("Yes to all", to four choices); written by CAD-0009; amends D-62 and D-64; withdraws D-89; beside D-381]
Stephen had said the same day that a new Panel kind is specified and built when a Motif has a good reason for one. The first two points apply that to screens in a chat.
- **Parked: views inside chat apps** (MCP Apps, D-62, D-63). CAD-0009, MUI-0001, MUI-0002 and FUG-0008 aren't built for now. D-62's rules, D-63's limits and the contract in Counterpoint (CTR-0008) stand unused.
- **What unparks them:** a Motif in this repository has a Tool whose answer a person needs to look at or press, where text in the chat, a form (CAD-0012) or an Overture page won't do. Its story names that reason and Stephen agrees. CAD-0009 and MUI-0001 then come back first, with only that Motif's own view behind them. CAD-0009's drafted plan (`development/backlog/plans/CAD-0009.md`) is the place to start; it was never reviewed.
- **Withdrawn: Overture's chat as a host for Motif UIs** (D-89, OVT-0008). On the website Overture draws everything itself, from Panels (D-381).
- **The Owner's approval page takes the place of REP-0013's Proposal view.** The Owner reads a Proposal in the browser, on Overture's page (OVT-0015, planned with FER-0013), where no model reads it. REP-0013 is withdrawn. `repertoire.propose` stays closed on production until that page is live there, and OVT-0015 opens it, with a live check that sees it.
- **The status page (OVT-0012) comes before the spend limit (OPS-0008).** The limit still comes before any new Motif calls a model.
- **The blog's reading pages go live before Reactions and Votes on them.** FUG-0010's plan makes the split.

*What it costs:* no Tool can be kept from the model in a chat app, because marking one app-only is CAD-0009's. So the Owner's Disable is a command and not a button, and when the Owner asks a client for the full text of a Message, a Response or a Proposal, that client's model reads it, whatever the host. `development/threat-model.md` says so beside the risks it touches.
*Why:* serving views shows nobody anything until a Motif has one worth showing, and adds a boundary to guard from its first day. The chat page would need a second origin and a new boundary for something Panels already do.
*Alternatives:* build the views now, with the status view first (`/status` shows the same facts to people whose agent can't connect too); withdraw the views as well (the contract and the plan are sound, and an inbox or a table of results may yet earn one).
