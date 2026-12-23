---
id: CAD-0013
context: Gateway
epic: CAD
title: A write that runs past Cadence's wait finishes, and the client is told to check before trying again
status: done
type: edge
wave: null   # any time after CAD-0012
branch: story/CAD-0013-timed-out-writes-finish
model_tier: top
paths:
  - crates/counterpoint/src/calls.rs
  - crates/counterpoint/src/manifest.rs
  - crates/counterpoint/tests/calls_behaviour.rs
  - crates/counterpoint-wasm/src/calls.rs
  - crates/counterpoint-wasm/tests/entry_points.rs
  - edge/packages/counterpoint/src/index.ts
  - edge/packages/counterpoint/test/**
  - edge/packages/counterpoint/README.md
  - edge/workers/cadence/src/domain/result.ts
  - edge/workers/cadence/src/shell/call_motif.ts
  - edge/workers/cadence/src/shell/held_write.ts
  - edge/workers/cadence/src/shell/log.ts
  - edge/workers/cadence/src/shell/mcp.ts
  - edge/workers/cadence/src/shell/public_chat.ts
  - edge/workers/cadence/src/shell/within.ts
  - edge/workers/cadence/test/**
  - edge/workers/cadence/vitest.config.ts
  - development/threat-model.md
  - development/runbooks/lockdown.md
  - development/runbooks/incidents/leaked-grant-or-owner-token.md
  - development/backlog/epics/CAD*.md
  - development/backlog/stories/OPS-0005-backups-and-restore.md
  - development/backlog/followups/**
  - GLOSSARY.md
depends_on: [CAD-0007, CAD-0012, FER-0009]
decisions: [D-24, D-37, D-60, D-91, D-196, D-360, D-394, D-404]
blocked_by_oq: []
acceptance:
  - "Given a Tool that may write, when its Motif is still working after Cadence stops waiting, then the client is answered at the usual time and the Motif's call goes on to its end, for at most about 30 seconds from when the write began"
  - "Given a call to a Tool that may write, when the client disconnects before the answer, then the Motif's call still goes on to its end, within the same limit (shown by the call being held before it settles; a real disconnect can't be tested locally)"
  - "Given a Tool that may write and no answer in time, then the client gets a Tool error saying the change may or may not have gone through, to wait a minute, check, and only then try again"
  - "Given a Tool that only reads and no answer in time, then the answer is 'The tool failed.', as today, and Cadence keeps nothing running for it"
  - "Counterpoint says whether a Tool may write: not when its manifest marks it read-only; yes when it marks it otherwise; with no mark, by its required Scope's effect, a Scope the policy doesn't list counting as a write"
  - "Given a write that answers, throws or is cut at that limit after Cadence stopped waiting, then one log line says so with the request id, Motif, Tool, how it ended and how long it took"
  - "A timed-out write counts once on the isolate's breaker, as a timeout, when Cadence stops waiting; how it ends later changes nothing there"
  - "The Lockdown and leaked-Grant runbooks say to wait a minute after the press or the revoke before judging what changed or restoring data"
security:
  - "Given any Motif, when its write times out, then the client's text is fixed and holds nothing the Motif said or threw, no Motif state, and no limit's value; the late answer never reaches a client"
  - "Given a caller without the Tool's Scope, or a Motif that is Offline or Disabled, when it calls a write Tool, then the answer is the same as today and nothing is kept running"
  - "Given a late answer or error holding personal data or internal detail, then no log line holds any of it"
  - "Given a Motif that marks a write Tool read-only, then only that Tool's own timeout answer and lifetime change; no access decision reads the mark"
  - "Given a caller that makes many writes time out, then each still counts against its Grant's limit and the isolate's breaker, and each is kept running at most about 30 seconds from when it began"
  - "Given a write already started when the Owner presses Lockdown or revokes its Grant, then every new call is still refused at once, and that write ends at most about 30 seconds from when it began"
tasks:
  - "Counterpoint: whether a Tool may write, through WASM and the TS package"
  - "Cadence: keep a write's call alive, the timed-out-write answer, the late line"
  - "Threat model B3, Glossary, the decision"
---

## Intent
When a write takes longer than Cadence waits, it should finish what it started instead of being cut off part way, and the person's agent should be told the truth: the change may have gone through, so check before trying again. Today it reads "The tool failed.", which invites a second attempt at something that may already have happened.

## Notes
Cloudflare cancels a called Worker's work when the caller's own execution ends, unless the caller handed the call to `waitUntil`. Cadence holds a write until the claims that allowed it expire (30 seconds from the request), or until it stops waiting if that is later.

## Out of scope
Making a repeated write harmless (each Motif's own story; Repertoire's import is separate work). A thrown call, whose answer stays "The tool failed." How long Cadence waits. The public chat and page reads, which reach no write.
