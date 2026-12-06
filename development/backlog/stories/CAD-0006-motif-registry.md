---
id: CAD-0006
context: Gateway
epic: CAD
title: Motif registry - a Durable Object and a scheduled probe
type: edge
wave: null   # after CTR-0007 and CAD-0002
branch: story/CAD-0006-motif-registry
model_tier: top
paths:
  - edge/workers/cadence/src/domain/registry/**
  - edge/workers/cadence/src/shell/registry/**
  - edge/workers/cadence/test/registry/**
  - edge/workers/cadence/wrangler.jsonc
  - development/architecture.md
depends_on: [CTR-0007, CAD-0002]
decisions: [D-60, D-02, D-06, D-24, D-27, D-30, D-32, D-35, D-46, D-47]
blocked_by_oq: []
acceptance:
  - "Given two bound Motifs, when the scheduled probe runs, then each Motif's manifest is fetched on its own with a timeout and its health is folded with Counterpoint and stored"
  - "Given one Motif that times out, when the probe runs, then the other Motif's result is still stored"
  - "Given a probe run, when it ends, then each state change is one structured log line with Motif, from, to and reason"
  - "Given the Owner disables or enables a Motif, when the registry records it, then the state follows Counterpoint's fold and the history keeps who and how"
  - "the registry snapshot can be read in one call and carries a version that increases on every change"
  - "wrangler.jsonc declares the Durable Object, its migration and the Cron Trigger in every environment, and the thresholds and cache time come from environment config, not code"
  - "development/architecture.md shows the registry as Cadence's storage"
  - "Cadence's src/domain holds no IO and the shell makes no health decision of its own"
security:
  - "Given a Motif that returns a huge or deeply nested manifest to the probe, when it is read, then it is refused by the size and depth limits before parsing finishes, and counted as a failed probe"
  - "Given a Motif that never answers, when the probe runs, then the probe ends at its timeout and the run still finishes for every other Motif"
  - "Given anything other than Cadence's own code or the Owner's command-line path (CAD-0008), when it tries to reach the registry Durable Object, then there is no route or binding that lets it"
  - "Given a probe or Owner action, when it is stored or logged, then it holds no Subject, Grant, token, Tool arguments or result text"
  - "Given a Motif's probe error carries internal detail, when it is stored as a reason, then only a reason code is kept and the detail goes to the log"
  - "Given many Disable and Enable actions or probe runs, when they are stored, then storage grows only by the bounded history"
  - "Given the Durable Object errors partway through a probe run, when the run ends, then the previous snapshot stands whole and no half-written state is read"
  - "Given staging or production, when anyone requests the scheduled handler over HTTP, then nothing runs; the local test path for Cron Triggers works only under wrangler dev"
tasks:
  - "MotifRegistry Durable Object: snapshot, fold events through Counterpoint, bounded history"
  - "scheduled handler: probe every MOTIF_* binding in parallel with a timeout"
  - "Owner Disable and Enable as RPC methods on the Durable Object, reached only from Cadence's code and the command-line path (no public route)"
  - "wrangler.jsonc: Durable Object binding, migration, Cron Trigger per environment; config keys for thresholds"
---

## Intent
Cadence knows, from one shared place, whether each Motif is up, without asking it on every call and without any change to Motifs (D-60).

## Notes
- D-60 chose a Cron Trigger over a Durable Object alarm because the trigger is declared in config; the plan may revisit with a reason.
- Workers Cron Triggers run at most once a minute; if that is too coarse, the isolate breakers cover the gap (FU-064 if not enough).
- The registry is per environment (D-46): `polyphony-cadence-<environment>`'s own Durable Object namespace.

## Out of scope
Using the snapshot on the request path (CAD-0007). Cadence's own Tools (CAD-0008).
