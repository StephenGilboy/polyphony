---
id: KIT-0007
context: Motif
epic: KIT
title: Segue runs one approved release of an added Motif in a sandbox
type: security
wave: null   # after KIT-0003; the first story of hosting
branch: story/KIT-0007-segue-runs-a-release-in-a-sandbox
model_tier: top
paths:
  - edge/workers/segue/**
  - edge/pnpm-lock.yaml
  - development/scripts/environments/**
  - development/scripts/deploy/**
  - development/scripts/tests/**
  - development/review/abuse-cases.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [CTR-0011, KIT-0001, KIT-0003]
decisions: [D-02, D-24, D-46, D-47, D-60, D-406, D-456, D-457]
blocked_by_oq: []
acceptance:
  - "Given an approved release of the sample Motif built with the kit, when Cadence's signed call arrives, then the Tool runs in a sandbox and its answer comes back"
  - "Given a second call to the same version, then the sandbox already loaded is used"
  - "Given a new version, or any changed setting, then the next call runs in a new sandbox"
  - "Given two Motifs, when one uses up its processor time or memory, then its caller gets a plain error and the other still answers"
  - "Given no Motif is added, then Segue answers that it has none, and nothing is loaded"
  - "Given a deploy, then Segue is on staging and not on production, and gets the claims' verifying keys the way every Motif does"
security:
  - "Given claims that are forged, expired, for another Motif, another Tool or other arguments, when Segue gets them, then no code of the author's runs, also when the bundle has no check of its own"
  - "Given Fermata doesn't answer, or says paused, removed or locked down, when a call arrives, then nothing runs"
  - "Given a call in progress, when the Motif is paused, removed or gone back from, or Lockdown is pressed, or Fermata can't be asked, then within two seconds its caller is told, a later answer is thrown away and nothing more is started; code that runs on reaches nothing and ends at its own limits"
  - "Given Fermata answers slowly or not at all, when a call is in progress, then the same bound holds"
  - "Given a write that was ended, then its caller hears that the change may have gone through"
  - "Given the stand-in for approvals, when it is deployed, then it always answers no, and a test fails if it is still there once FER-0024 is on main"
  - "Given a stored file whose hash isn't the one in the approved Release file, when it is loaded, then it is refused"
  - "Given a Motif that opens a request, a socket, a DNS lookup or an EventSource, when it declared no address, then each fails"
  - "Given a Motif that looks for bindings, keys, another Motif's memory or a cache, then it finds only what it was given"
  - "Given a Motif whose running manifest differs from the approved one, then it is refused and Segue records why"
  - "Given a read Tool and a write Tool of one Motif, then they never share a sandbox"
  - "Given any Worker but Cadence, when the environment check reads its config, then a binding to Segue's entrypoint for calls is refused, and so is a sandbox loader on any Worker but Segue"
  - "Given any run, then no log line holds an argument, an answer or the author's text"
tasks:
  - "PR 1: the Worker, its config rules and the claims check, with nothing to run"
  - "PR 2: loading by fingerprint, read and write apart, the limits, and ending what runs"
  - "PR 3: the hostile Motif's tests, the threat model's boundary, and staging"
---

## Intent
Code that Polyphony didn't write can answer an agent without being able to touch anything but what the Owner approved. Everything else in this phase hangs on this Worker, so it comes first.

## Interface
```
Segue.call(motif, signedClaims, tool, argsJson, metaJson, requestState, inputResponsesJson) -> string
port Approvals   mayRun(motif) -> { installation, version, fingerprint, standIn? } | no        a stand-in here, Fermata in FER-0024
port Files       read(sha256) -> bytes | none                                         a stand-in here, R2 in KIT-0011
```

## Notes
- **Can start when KIT-0003 is on `main`**, beside phase 2: the approvals and the files are ports with stand-ins, so it doesn't wait for Fermata's pages. On staging it has nothing to run until KIT-0011.
- Closes FU-744's question for added Motifs: the deploy derives the claims pair and gives every verifier the public half (D-388), and Segue is one more. A sandbox gets it from Segue.
- Cloudflare allows four different Dynamic Workers in flight for one request, and ten for one Durable Object (docs read 2026-12-26). One call needs one. A run over many Motifs must not start them all from one request.
- Price, read 2026-12-26: 1,000 different sandboxes a month are included, then $0.002 each a day. A Motif used daily takes about 60 a month, because reading and writing are apart.
- **This story makes the Durable Object for each Motif.** It knows what is running, so that it can be ended. KIT-0009 adds the budget to it and KIT-0010 the alarm.
- What "ended" means, and why the code itself may run on, is in D-456. A Durable Object facet has an `abort` that Cloudflare says shuts it down (docs read 2026-12-26). The plan may try it, but no line here rests on it.
- **For the plan:** when one question is lost, the last yes runs out just before the next answer comes. Let the gate wait for the answer on its way, or ask a little more often.
- On staging the stand-in always says no, so the bound is tested here with a clock and measured on Cloudflare in KIT-0014.
- The entrypoint rule is for calls only: KIT-0012 lets the `backup` Worker bind another entrypoint.
- `worker_loaders` isn't a key the environment check knows. Allow it for Segue alone.
- The trial's Worker (branch `claude/project-thread-ug8ml9`, `infra/spikes/outside-motifs`) is a starting point, not code to copy. Its hostile Motif's tricks become this story's and KIT-0009's tests.
- Cloudflare launched Dynamic Workers as an open beta this year. Its pages carried no beta label on 2026-12-26, and no notice of general availability was found. The plan looks again and says what it found.

## Out of scope
A database (KIT-0008). Addresses and links (KIT-0009): until then a release that names any is refused. Timers (KIT-0010). Fetching a release (KIT-0011). Cadence's side (CAD-0016).
