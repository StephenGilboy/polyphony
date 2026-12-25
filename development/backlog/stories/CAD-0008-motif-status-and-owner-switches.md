---
id: CAD-0008
context: Gateway
epic: CAD
title: Motif status as a Tool, and the Owner's switch from the command line
status: done
type: security
wave: null   # PR 1 can start at once; PRs 2 to 4 after CTR-0011's PR 3, which edits the same Cadence files (plan)
branch: story/CAD-0008-motif-status
model_tier: top
paths:
  - edge/workers/cadence/src/domain/own_tools/**
  - edge/workers/cadence/src/shell/own_tools/**
  - crates/counterpoint/src/policy/**
  - crates/counterpoint/tests/policy_*.rs
  - crates/counterpoint/src/policy.rs
  - crates/counterpoint/src/calls.rs
  - crates/counterpoint/src/own_tools.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/health/view.rs
  - crates/counterpoint/tests/own_tools_*.rs
  - crates/counterpoint/tests/health_*.rs
  - crates/counterpoint/tests/schema_export.rs
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/src/**
  - crates/counterpoint-wasm/tests/**
  - edge/packages/counterpoint/**
  - edge/workers/cadence/src/index.ts
  - edge/workers/cadence/src/shell/mcp.ts
  - edge/workers/cadence/src/shell/owner_switch.ts
  - edge/workers/cadence/src/shell/registry/durable_object.ts
  - edge/workers/cadence/test/**
  - edge/workers/fermata/test/**
  - development/scripts/motif-switch/**
  - development/scripts/tests/motif-switch/**
  - development/scripts/environments/**
  - development/scripts/tests/environments/**
  - development/scripts/tests/live/**
  - development/scripts/tests/deploy/deploy.test.sh
  - development/live/**
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
  - development/runbooks/motif-switch.md
  - development/runbooks/owner-sign-in.md
  - development/runbooks/README.md
  - development/runbooks/incidents/flood-on-antiphon-or-fugue.md
depends_on: [CAD-0007, CAD-0003, CTR-0005, CTR-0008, FER-0009, OPS-0006, OPS-0004, CTR-0011]
decisions: [D-433, D-61, D-60, D-160, D-379, D-10, D-24, D-34, D-37, D-38, D-30, D-32, D-35, D-42]
blocked_by_oq: []
acceptance:
  - "Cadence's own Tool manifest, for the reserved Motif cadence, is built in code and passes the same Counterpoint checks as any Motif's"
  - "cadence:read is in the Public scope set and cadence:read_private is a Private scope, decided by Counterpoint's grantable-scopes function and nowhere else"
  - "Given a Visitor's Grant, when cadence.motifs is called, then it lists the state and last change of the Motifs that Grant can see, and nothing else"
  - "Given a Grant that can see no Motif, when cadence.motifs is called, then the answer is an empty list with the one fixed note that says so"
  - "Given the Owner's Grant with cadence:read_private, when cadence.motifs is called, then it also shows reasons, manifest digests and recent transitions for every Motif"
  - "Given Stephen runs the documented command, when he disables or enables a Motif, then the registry changes through ownerAction as CommandLine, the change is logged, and the command prints the state it read back"
  - "Given a Disable, when the command ends, then it prints how soon calls stop: normally within the snapshot's fresh time, at worst its maximum age when the registry can't be read, and that a write already running may still finish"
  - "Given an enabled Motif, when the next one-minute probe run accepts it, then it takes calls again"
  - "cadence.motifs is Cadence's only own Tool: there is no Disable Tool and no Enable Tool"
  - "every answer has complete text content, so an agent without MCP Apps gets the same information"
security:
  - "Given any token, the Owner's included, when it calls cadence.disable_motif, then it is an unknown Tool and nothing changes"
  - "Given any token, when a client calls a Tool named cadence.enable_motif or any other unlisted cadence Tool, then it is unknown and nothing changes"
  - "Given a Visitor token, when it calls cadence.motifs, whatever arguments it sends, then a private Motif is absent, as a Motif that doesn't exist is"
  - "Given a Tool result or profile text telling the Owner's model to disable or enable a Motif, when the model tries, then no Tool can do it"
  - "Given the command names cadence, an unknown Motif or a look-alike name, when it is run, then it is refused and nothing changes"
  - "Given the registry can't be written, when the command is run, then it reports failure and never claims success; if the answer is lost it says the state is not known"
  - "Given someone who can't edit Workers in the Cloudflare account, when they try the command-line path, then it is unreachable: no public route, no workers.dev and no Worker in the repo binds it; and the command refuses to run in CI and no workflow names it"
  - "Given a Cloudflare account that doesn't have this environment's Cadence, whether found or given by hand, when the command is run, then it stops before anything is uploaded"
  - "Given the command-line path is used, when it changes a Motif, then the history records how = command line, and during Lockdown it changes the registry without lifting Lockdown"
  - "Given an attacker with a stolen Owner token, when they try to switch Motifs, then nothing they can call does it; and however often the command is run, each change is logged and the history stays bounded"
  - "Given a Motif disabled by the command, when Lockdown is cleared later, then the Motif stays Disabled"
  - "Given a Motif bound under the name cadence, when Cadence starts, then the binding is refused and Cadence's own Tools are unaffected"
  - "Given Cadence's own Tools run without a service binding, when they are called, then they still pass the same Scope check and the same log line as a Motif call"
  - "Given a Grant made before this story, when it calls cadence.motifs, then it is refused with 403 insufficient_scope naming cadence:read, and its other Scopes keep working"
  - "Given the chat, when it lists or calls Tools, then cadence.motifs is not among them"
tasks:
  - "Cadence's own manifest and handler in its domain and shell"
  - "add cadence:read and cadence:read_private to Counterpoint's grantable scopes, with CTR-0005's tests"
  - "command-line status, Disable and Enable through Cadence's OwnerSwitch entrypoint, run with Stephen's own Cloudflare login, and a runbook"
---

## Intent
The Owner sees Motif health from his own chat client and can switch a Motif off and on from his terminal, Visitors see whether the public Motifs are up, and nothing about this lets a caller see or do more than their Scopes allow (D-61). Agents are first class: this is a Tool before it is a page.

## Notes
- The status view itself (an MCP App) is MUI-0002; this story returns JSON text only.
- **Changed by the plan (2026-12-23):** Disable was to be an app-only Tool as well. No Tool can be hidden from the model before CAD-0009, so this story ships the command only. The plan says why.
- **OPS-0008 is no longer a dependency (plan, 2026-12-23).** Nothing here uses the spend ceiling. The two were ordered only because both listed the cost page; that page now points to the flood page for the switch, and only OPS-0008 finishes it.
- `development/runbooks/incidents/flood-on-antiphon-or-fugue.md` is in paths because OPS-0006's runbook check refuses its `(planned: CAD-0008)` marker once this story's PR notes exist; replace the marker with the real runbook. OPS-0004 also edits that page, so this story comes after it.

## Out of scope
Disable or Enable from a chat client. An Owner page for either (CAD-0015). An Owner email alert when a Motif goes Offline (FU-061).
