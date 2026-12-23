---
group: "2026-12-06 Motif registry and Motif UIs"
---

### D-61 Cadence serves a few Tools of its own under the reserved Motif id `cadence` [PROPOSED 2026-12-06; status for Visitors and the risk below DECIDED 2026-12-06 by Stephen]
- `cadence` is a reserved Motif id. Counterpoint refuses a bound Motif or manifest that claims it. Cadence's own Tool manifest is built in code and checked by the same Counterpoint rules as any Motif's.
- `cadence.motifs` (Scope `cadence:read`, in the Public scope set: Stephen decided Visitors see the status of the Motifs they can connect to, so nobody has to wonder "is it me or is it down") returns each Motif's state and when it last changed, **only for Motifs the caller's Scopes can see**. Holders of `cadence:admin` also see reasons, manifest digests and recent transitions.
- `cadence.disable_motif` needs `cadence:admin`, a Private scope (only the Owner, D-10, released by TOTP, D-34). It is an app-only Tool (D-63): an MCP Apps host offers it as a button in the status view, not to the model. Disable needs only the Scope: it narrows, it can be undone, and it is the safe move when a Motif misbehaves.
- **Enable is not a Tool in v1.** Re-enabling a Motif the Owner switched off for safety is the dangerous direction, and a prompt-injected model in the Owner's client must not be able to do it. So Enable, like Disable, is available from the command line and nowhere else: a command run with Stephen's own Cloudflare credentials, built the same way as FER-0009's Lockdown command and reaching the registry through no public route. CAD-0008's plan names the exact mechanism. No TOTP code is ever typed into a chat client's view. An Owner page on Fermata, where codes are already entered, can add Enable later (FU-065).
- Every Disable and Enable is logged with who and how; the registry history keeps it.
- Lockdown (D-37) outranks the registry: clearing Lockdown doesn't change any Motif's state.
*Why:* agents first: the Owner manages Motifs from the same chat client he uses them from. Cadence's own Tools need no service binding and no claims, because they run in Cadence; the reserved id keeps them from colliding with a Motif.
*Accepted risk (Stephen, 2026-12-06):* a prompt-injected model in the Owner's client, on a host that ignores app-only visibility, could disable a Motif. The damage is one Motif unavailable until the Owner re-enables it from the command line, and the history shows it.
*Amended 2026-12-23 by D-434 (PROPOSED):* `cadence.disable_motif` isn't built while views are parked, because no Tool can be marked app-only before CAD-0009. Disable is a command, as Enable is.
*Amended 2026-12-23 by D-433:* there is no Disable Tool for now; Disable is a command, as Enable is. The Owner's Scope is `cadence:read_private`, not `cadence:admin`, and only reads.
