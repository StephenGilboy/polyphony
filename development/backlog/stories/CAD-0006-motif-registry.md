---
id: CAD-0006
context: Gateway
epic: CAD
title: Motif registry - a Durable Object and a scheduled probe
status: done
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
  - edge/workers/cadence/src/index.ts
  - edge/workers/cadence/src/shell/log.ts
  - edge/workers/cadence/vitest.config.ts
  - edge/workers/cadence/test/node/**
  - edge/packages/counterpoint/src/index.ts
  - edge/packages/counterpoint/test/**
  - development/scripts/environments/**
  - development/scripts/tests/environments/**
  - development/scripts/deploy/lib/config.mjs
  - development/scripts/tests/deploy/**
  - .github/workflows/deploy.yml
  - development/self-hosting.md
  - development/scripts/tests/self-hosting/**
  - development/threat-model.md
  - requirements/decisions.md
  - requirements/decisions/**
  - crates/counterpoint/src/health/**
  - crates/counterpoint/src/health.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint-wasm/**
  - edge/packages/testkit/src/environments.ts
  - edge/packages/testkit/test/**
  - development/scripts/repo-settings/settings.json
  - development/runbooks/deploy.md
  - development/runbooks/production-launch.md
  - development/scripts/deploy/lib/cli.mjs
  - edge/packages/counterpoint/src/runtime.ts
  - edge/workers/cadence/test/env/production.test.ts
depends_on: [CTR-0007, CAD-0002, FER-0004]
decisions: [D-60, D-02, D-06, D-24, D-27, D-30, D-32, D-35, D-46, D-47]
blocked_by_oq: []
acceptance:
  - "Given two bound Motifs, when the scheduled probe runs, then each Motif's manifest is fetched on its own with a timeout and its health is folded with Counterpoint and stored"
  - "Given one Motif that times out, when the probe runs, then the other Motif's result is still stored"
  - "Given a probe run, when it ends, then each state change is one structured log line with Motif, from, to and reason (from, to and reason as the `motif_transition` line's reason code words)"
  - "Given the Owner disables or enables a Motif, when the registry records it, then the state follows Counterpoint's fold and the history keeps how (Tool or command line); who is always the Owner"
  - "the registry snapshot can be read in one call and carries a version that increases on every change"
  - "wrangler.jsonc declares the Durable Object (binding `REGISTRY`, class in `exports`, the same map at every level), and the Cron Trigger in every environment; the Health policy comes from deploy config per environment, never the repo, and a deploy without it refuses before anything deploys"
  - "development/architecture.md shows the registry as Cadence's storage"
  - "Cadence's src/domain holds no IO and the shell makes no health decision of its own"
  - "Given a binding the registry doesn't know, when the next probe run ends, then it is in the registry; no run ever removes an entry"
  - "Given the Owner acts on a Motif that is neither bound nor in the registry, then it is refused and nothing is stored"
security:
  - "Given a Motif that returns a huge or deeply nested manifest to the probe, when it is read, then it is refused by Counterpoint's size and depth limits before parsing, without the oversized text being copied into WASM, and counted as a failed probe"
  - "Given a Motif that never answers, when the probe runs, then the probe ends at its timeout and the run still finishes for every other Motif"
  - "Given anything other than Cadence's own code or the Owner's command-line path (CAD-0008), when it tries to reach the registry Durable Object, then there is no route or binding that lets it: Cadence's DO has no `fetch`, no route reaches it, and the checker refuses any Worker's DO binding with `script_name`"
  - "Given a probe or Owner action, when it is stored or logged, then it holds no Subject, Grant, token, Tool arguments or result text"
  - "Given a Motif's probe error carries internal detail, when it is stored as a reason, then only a reason code is kept, and the log names the binding and a code, never the detail"
  - "Given many Disable and Enable actions or probe runs, when they are stored, then storage grows only by the bounded history"
  - "Given the Durable Object errors partway through a probe run, when the run ends, then the previous snapshot stands whole and no half-written state is read"
  - "Given staging or production, when anyone requests the scheduled handler over HTTP, then nothing runs; the local test path for Cron Triggers works only under wrangler dev"
  - "Given a caller holding the registry binding, when it records a probe run, then it can pass only raw answers for bound Motifs, never an outcome or a digest"
  - "Given the Health policy is missing or refused, when the probe runs, then nothing is stored and the log names the setting, never its value"
tasks:
  - "MotifRegistry Durable Object: snapshot, fold events through Counterpoint, bounded history"
  - "scheduled handler: probe every MOTIF_* binding in parallel with a timeout"
  - "Owner Disable and Enable as RPC methods on the Durable Object, reached only from Cadence's code and the command-line path (no public route)"
  - "wrangler.jsonc: Durable Object binding, `exports`, Cron Trigger per environment; config keys for thresholds"
---

## Intent
Cadence knows, from one shared place, whether each Motif is up, without asking it on every call and without any change to Motifs (D-60).

## Notes
- D-60 chose a Cron Trigger over a Durable Object alarm because the trigger is declared in config; the plan may revisit with a reason.
- Workers Cron Triggers run at most once a minute; if that is too coarse, the isolate breakers cover the gap (FU-064 if not enough).
- The registry is per environment (D-46): `polyphony-cadence-<environment>`'s own Durable Object namespace.
- Order with CAD-0003: its PR 1, then this story's PRs 1 and 2, then its PR 2 (after FU-470), then this story's PR 3. CAD-0003 is deliberately not in `depends_on` (plan, Contexts and paths). This story's PR 3 adds the B3 probe line to the threat model; CAD-0003's PR 3 adds the B2/B4 rows, and the two land in either order.

## Out of scope
Using the snapshot on the request path (CAD-0007). Cadence's own Tools (CAD-0008).
