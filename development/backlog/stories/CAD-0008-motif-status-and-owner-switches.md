---
id: CAD-0008
context: Gateway
epic: CAD
title: Cadence's own Tools - Motif status and the Owner's Disable and Enable
type: security
wave: null   # after CAD-0007, CAD-0003, CTR-0005, FER-0007 and FER-0009
branch: story/CAD-0008-motif-status
model_tier: top
paths:
  - edge/workers/cadence/src/domain/own_tools/**
  - edge/workers/cadence/src/shell/own_tools/**
  - edge/workers/cadence/test/own_tools/**
  - crates/counterpoint/src/policy/**
  - crates/counterpoint/tests/policy_*.rs
  - development/runbooks/motif-switch.md
depends_on: [CAD-0007, CAD-0003, CTR-0005, FER-0007, FER-0009]
decisions: [D-61, D-60, D-10, D-24, D-34, D-36, D-37, D-38, D-30, D-32, D-35, D-42]
blocked_by_oq: []
acceptance:
  - "Cadence's own Tool manifest, for the reserved Motif cadence, is built in code and passes the same Counterpoint checks as any Motif's"
  - "cadence:read is in the Public scope set and cadence:admin is a Private scope, decided by Counterpoint's grantable-scopes function and nowhere else"
  - "Given a Visitor's Grant, when cadence.motifs is called, then it lists the state and last change of the Motifs that Grant can see, and nothing else"
  - "Given the Owner's Grant with cadence:admin, when cadence.motifs is called, then it also shows reasons, manifest digests and recent transitions for every Motif"
  - "Given the Owner's Grant with cadence:admin, when cadence.disable_motif is called for a Motif, then it is Disabled and the change is logged with who and how"
  - "Given the Owner's Grant with cadence:admin and a valid TOTP or backup code, when cadence.enable_motif is called, then the Motif is enabled, a probe runs at once, and the change is logged"
  - "cadence.disable_motif and cadence.enable_motif are app-only Tools and carry the destructive annotation"
  - "Given the MCP path is unusable, when Stephen runs the documented command, then a Motif is disabled or enabled exactly as through the Tools"
  - "every answer has complete text content, so an agent without MCP Apps gets the same information"
security:
  - "Given a Visitor token, when it calls cadence.disable_motif or cadence.enable_motif, then it gets 403 insufficient_scope and nothing changes"
  - "Given an Owner token but no valid code, when cadence.enable_motif is called, then it is refused and the failed code counts toward the per-Owner lockout"
  - "Given a TOTP code already used for another action, when it is sent with cadence.enable_motif, then it is refused (replay)"
  - "Given a Visitor token, when it asks for the status of a private Motif by name, then the answer is the same as for a Motif that doesn't exist"
  - "Given a Tool result or profile text telling the Owner's model to enable a Motif, when the model tries, then it has no code to send and the call is refused"
  - "Given a Motif disabled through a Tool, when Lockdown is cleared later, then the Motif stays Disabled"
  - "Given a Motif bound under the name cadence, when Cadence starts, then the binding is refused and Cadence's own Tools are unaffected"
  - "Given Cadence's own Tools run without a service binding, when they are called, then they still pass the same Scope check and the same log line as a Motif call"
tasks:
  - "Cadence's own manifest and handlers in its domain and shell"
  - "add cadence:read and cadence:admin to Counterpoint's grantable scopes, with CTR-0005's tests"
  - "TOTP or backup code check for Enable through Fermata over the existing binding, reusing FER-0007's rules"
  - "command-line path through FER-0009's mechanism, and a runbook"
---

## Intent
The Owner sees and controls Motif health from his own chat client, Visitors see whether the public Motifs are up, and nothing about this lets a caller see or do more than their Scopes allow (D-61). Agents are first class: this is a Tool before it is a page.

## Notes
- The status view itself (an MCP App) is MUI-0002; this story returns text and structured data only.
- Research (D-42): MCP security best practices on tool annotations and destructive actions; the OWASP MCP Top 10; host behaviour for app-only Tools in the MCP Apps spec.

## Out of scope
An Owner email alert when a Motif goes Offline (FU-061).
