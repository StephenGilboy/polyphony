---
group: "2026-12-23 What waits, and what comes first (CAD-0009)"
---

### D-434 Views inside chat apps wait until a Motif has a good reason for one; Overture's chat won't host them [the four answers under Decided are DECIDED by Stephen 2026-12-23; everything under Proposed is PROPOSED, his by merging; written by CAD-0009; amends D-61, D-62 and D-64; withdraws D-89; beside D-381]
**Decided.** Stephen answered "Yes to all" to four choices:
- **Views inside chat apps are parked** (MCP Apps, D-62, D-63) until a Motif has a good reason for one, as with Panel kinds. CAD-0009, MUI-0001, MUI-0002 and FUG-0008 aren't built for now. There is no Disable button in a chat app; a command does it.
- **The Owner's approval page takes the place of REP-0013's Proposal view.** The Owner reads a Proposal in the browser, on Overture's page (OVT-0015, planned in #509), where no model reads it. REP-0013 is withdrawn.
- **The status page (OVT-0012) comes before the spend limit (OPS-0008).** The limit still comes before any new Motif calls a model.
- **The blog's reading pages go live before Reactions and Votes on them.** FUG-0010's plan makes the split.

**Proposed**, as our reading of those answers and what follows from them:
- **What brings views back:** a Motif in this repository has a Tool whose answer a person needs to look at or press, where text in the chat, a form (CAD-0012) or an Overture page won't do. Its story names that reason and Stephen agrees. CAD-0009 and MUI-0001 then come first, with only that Motif's own view behind them. Until then D-62's rules, D-63's limits and the contract in Counterpoint (CTR-0008) stand unused. CAD-0009's drafted plan (`development/backlog/plans/CAD-0009.md`) is the place to start; it was never reviewed.
- **Overture's chat won't host Motif UIs.** D-89 and OVT-0008 are withdrawn, because on the website Overture draws everything itself, from Panels (D-381).
- **Disable is not a Tool while views are parked.** D-61 makes it an app-only Tool, and nothing can mark a Tool app-only before CAD-0009, so every chat app would offer it to the model. CAD-0008 on `main` still builds that Tool: it isn't built until its story is changed to match. Its reviewed plan (#523, on the planning shelf) makes Disable a command only.
- **Agents' text opens on production by its own stories.** `repertoire.propose` isn't opened there before the approval page works there; OVT-0015 opens it. The Shelf Tools need no approval page, since nobody approves a Sketch; REP-0019 opens them. REP-0006's reviewed plan (also on the shelf) adds that neither opens without a current live report from its reader harness.

*Accepted risk (Stephen's to accept with the merge):* while views are parked, a chat app's model reads the full text of any Message, Response or Proposal the Owner asks it for, and hostile text in one could steer that model into using other Tools. `development/threat-model.md` has the whole of it, under Accepted risks.
*Why:* serving views shows nobody anything until a Motif has one worth showing, and adds a boundary to guard from its first day. The chat page would need a second origin and a new boundary for something Panels already do.
*Alternatives:* build the views now, with the status view first (`/status` shows the same facts to people whose agent can't connect too); withdraw the views as well (the contract and the plan are sound, and an inbox or a table of results may yet earn one).
*Amended 2026-12-26 by D-465:* REP-0004's last PR opens `repertoire.propose` in production, before the approval page. What waits for the page is approving an agent's Proposal.
