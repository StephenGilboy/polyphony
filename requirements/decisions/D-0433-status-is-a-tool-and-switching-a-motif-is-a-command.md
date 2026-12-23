---
group: "2026-12-23 Motif status and the Owner's switch (CAD-0008)"
---

### D-433 Cadence's own Tools: status is a Tool, switching a Motif is a command [PROPOSED 2026-12-23; written by CAD-0008; amends D-61, D-160, D-379 and D-385]
- **One own Tool.** `cadence.motifs` is Cadence's only own Tool. `cadence:read` (Public) lists the Motifs the caller can see. `cadence:read_private` (Private; called `cadence:admin` in D-61, D-160 and D-385) adds reason, digest and history, and only that. A later Tool that writes takes a Scope of its own.
- **Disable and Enable are both a command** run with the Owner's own Cloudflare login. Whatever its route, it has no public address, no Worker in the repo binds it, and it changes the registry only through `ownerAction`, so Counterpoint judges it and the history keeps it. The route is Cadence's `OwnerSwitch` entrypoint if a read-only trial on staging passes; if not, CAD-0008's plan is reviewed again.
- **No Disable Tool** until a host can be told to keep it from the model (CAD-0009). An Owner page with a fresh code comes first if it can (CAD-0015).
- **`cadence` counts as live in every environment**, so its Scopes are offered, granted and accepted wherever Cadence runs. Every other Scope still needs its Motif live (D-379).
*Why:* every host would show the model a Disable Tool today, which is a wider risk than the one accepted on 2026-12-06. A status Tool has no such risk.
*Accepted risk (Stephen's to accept with the merge):* whoever can edit Workers in the Cloudflare account could reach the switch: the deploy tokens, staging's included, and an agent session that can use the Owner's Wrangler login. Each could already deploy a Cadence that does the same or worse.
*Alternatives:* wait for CAD-0009 and ship Disable as an app-only Tool (no switch until then); build the Owner page first (more work, and it needs the Owner's browser session, FER-0013).
