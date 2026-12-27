---
id: KIT-0002
context: Motif
epic: KIT
title: Every Motif answers calls through one shared pipeline
status: done
type: security
wave: null   # CTR-0011 is done; can start
branch: story/KIT-0002-one-call-pipeline
model_tier: top
paths:
  - edge/packages/motif/**
  - edge/pnpm-lock.yaml
  - edge/workers/motif-*/src/**
  - edge/workers/motif-*/test/**
  - edge/workers/motif-*/package.json
  - development/templates/motif/**
  - edge/workers/motif-*/tsconfig.json
  - edge/workers/cadence/test/dev/form_stub_entry.ts
  - edge/.oxlintrc.json
  - development/scripts/**
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [CTR-0011, CTR-0010, REP-0005]
decisions: [D-18, D-24, D-27, D-30, D-405]
blocked_by_oq: []
acceptance:
  - "Echo, Antiphon, Tonic, Fugue and Repertoire answer every call through one package, and none keeps a copy of the pipeline"
  - "a Motif supplies its id, its manifest, its own configuration, its argument check and its Tools, and may add its own refusals only after the Tool is authorized"
  - "each Motif's answers and log lines are the same before and after, shown by its existing tests with no expectation changed but for the tests that read source text or compare the copies, which the plan names"
  - "a new Motif made from the template holds only its own parts"
security:
  - "Given a call with bad claims, when any Motif gets it, then none of its argument check, refusals or Tools runs, its configuration builder never sees the call, its storage isn't read, and the refusal is the one every bad call gets"
  - "Given a Motif's own code, when it is written against the package, then it has no way to run a Tool before the claims, the Tool and the Scope are checked"
  - "Given a Motif whose code throws, when it is called, then the caller gets the fixed refusal and the log only the error's class"
  - "Given a Motif's own configuration problem, when it is logged, then the problem is named and its value never appears"
  - "Given a Motif that doesn't say which environments it serves, when it is built, then it doesn't compile; and Echo and Antiphon still refuse every call in production"
  - "Given a Motif that defines its own `call`, when it is built, then it doesn't compile"
  - "Given a Motif on the package, when its binding is used, then only `manifest` and `call` answer (and `scheduled` for Antiphon), held by a test on each real class"
tasks:
  - "PR 1: @polyphony/motif with Echo and the template on it"
  - "PR 2: Antiphon and Tonic"
  - "PR 3: Repertoire"
  - "PR 4: Fugue; the copies' drift test retired"
---

## Intent
The code that checks a call before a Motif sees it exists five times. A fix has to be made five times, and the kit would make it six, in repositories we can't fix. Move it to one package first, with nothing a caller can notice.

## Interface
Order, unchanged: shape, environment and configuration, claims, Tool and Scope, the Motif's own refusals, arguments, then the Tool. The Tool runner is async. Each Motif gives its own argument bound for each Tool, configuration builder, log outcomes and counts, and **the environments it serves, with no default**: Echo, Antiphon and the template say `local` and `staging` (D-18 keeps Echo out of production); Tonic, Fugue and Repertoire say `production` as well.

## Notes
- Closes FU-333 and FU-404, the same work filed twice. Fugue goes last: it has the most steps of its own (closed Responses, Owner Tools, senders, a larger bound for drafts).
- Two things a shared pipeline could lose: while Responses are closed, Fugue answers before the claims are kept for the log, so that line can't carry the Subject; and Antiphon has a log outcome of its own, `refused_chat`.
- Refactor only. A difference in behaviour found on the way is filed, not fixed here, unless it is a security fault. One is changed on purpose, accepted at the plan's review: every Motif tries a configuration failure that may pass again on the next call, as Tonic did.
- Each PR stands alone, so a Motif on the package and one still on its copy can deploy together.

## Out of scope
Publishing anything (KIT-0005). The Backup entrypoint (OPS-0005 has its own package).
