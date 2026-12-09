---
id: CAD-0008
context: Gateway
epic: CAD
title: Cadence's own Tools - Motif status and the Owner's Disable
type: security
wave: null   # after CAD-0007, CAD-0003, CTR-0005, CTR-0008, FER-0009, OPS-0004 and OPS-0008
branch: story/CAD-0008-motif-status
model_tier: top
paths:
  - edge/workers/cadence/src/domain/own_tools/**
  - edge/workers/cadence/src/shell/own_tools/**
  - edge/workers/cadence/test/own_tools/**
  - crates/counterpoint/src/policy/**
  - crates/counterpoint/tests/policy_*.rs
  - development/runbooks/motif-switch.md
  - development/runbooks/incidents/flood-on-antiphon-or-fugue.md
  - development/runbooks/incidents/model-cost-spike.md
depends_on: [CAD-0007, CAD-0003, CTR-0005, CTR-0008, FER-0009, OPS-0006, OPS-0004, OPS-0008]
decisions: [D-61, D-60, D-10, D-24, D-34, D-37, D-38, D-30, D-32, D-35, D-42]
blocked_by_oq: []
acceptance:
  - "Cadence's own Tool manifest, for the reserved Motif cadence, is built in code and passes the same Counterpoint checks as any Motif's"
  - "cadence:read is in the Public scope set and cadence:admin is a Private scope, decided by Counterpoint's grantable-scopes function and nowhere else"
  - "Given a Visitor's Grant, when cadence.motifs is called, then it lists the state and last change of the Motifs that Grant can see, and nothing else"
  - "Given the Owner's Grant with cadence:admin, when cadence.motifs is called, then it also shows reasons, manifest digests and recent transitions for every Motif"
  - "Given the Owner's Grant with cadence:admin, when cadence.disable_motif is called for a Motif, then it is Disabled and the change is logged with who and how"
  - "cadence.disable_motif is an app-only Tool and carries the destructive annotation, and there is no Enable Tool"
  - "Given Stephen runs the documented command, when he disables or enables a Motif, then the registry changes exactly as through the Tool, and an enabled Motif is probed at once"
  - "every answer has complete text content, so an agent without MCP Apps gets the same information"
security:
  - "Given a Visitor token, when it calls cadence.disable_motif, then it gets 403 insufficient_scope and nothing changes"
  - "Given any token, when a client calls a Tool named cadence.enable_motif or any other unlisted cadence Tool, then it is unknown and nothing changes"
  - "Given a Visitor token, when it asks for the status of a private Motif by name, then the answer is the same as for a Motif that doesn't exist"
  - "Given a Tool result or profile text telling the Owner's model to enable a Motif, when the model tries, then no Tool can do it"
  - "Given cadence.disable_motif names cadence, an unknown Motif, a private Motif the caller can't see, or a look-alike name, when it is called, then it is refused and nothing changes"
  - "Given the registry can't be written, when cadence.disable_motif is called, then it reports failure and never claims success"
  - "Given someone without Stephen's own Cloudflare credentials, when they try the command-line path, then it is unreachable: no public route, no workers.dev, nothing in CI can run it"
  - "Given the command-line path is used, when it changes a Motif, then the history records how = command line, and during Lockdown it changes the registry without lifting Lockdown"
  - "Given an attacker with a stolen Owner token, when they disable Motifs over and over, then each is logged, the history stays bounded, and the Owner re-enables from the command line"
  - "Given a Motif disabled through a Tool, when Lockdown is cleared later, then the Motif stays Disabled"
  - "Given a Motif bound under the name cadence, when Cadence starts, then the binding is refused and Cadence's own Tools are unaffected"
  - "Given Cadence's own Tools run without a service binding, when they are called, then they still pass the same Scope check and the same log line as a Motif call"
tasks:
  - "Cadence's own manifest and handlers in its domain and shell"
  - "add cadence:read and cadence:admin to Counterpoint's grantable scopes, with CTR-0005's tests"
  - "command-line Disable and Enable built like FER-0009's Lockdown command (the plan names the mechanism, e.g. a script run with Stephen's own credentials against a non-routable entrypoint), and a runbook"
---

## Intent
The Owner sees Motif health and can switch a Motif off from his own chat client, Visitors see whether the public Motifs are up, and nothing about this lets a caller see or do more than their Scopes allow (D-61). Agents are first class: this is a Tool before it is a page.

## Notes
- The status view itself (an MCP App) is MUI-0002; this story returns text and structured data only.
- Research (D-42): MCP security best practices on tool annotations and destructive actions; the OWASP MCP Top 10; host behaviour for app-only Tools in the MCP Apps spec.
- `development/runbooks/incidents/flood-on-antiphon-or-fugue.md` and `development/runbooks/incidents/model-cost-spike.md` are in paths because OPS-0006's runbook check refuses its `(planned: CAD-0008)` marker once this story's PR notes exist; replace the marker with the real command or runbook. OPS-0004 and OPS-0008 also finish the cost page (and OPS-0004 the flood page), so this story comes after both: the alert and the spend ceiling exist before the switch the page sends you to last.

## Out of scope
Enable from a chat client (FU-065). An Owner email alert when a Motif goes Offline (FU-061).
