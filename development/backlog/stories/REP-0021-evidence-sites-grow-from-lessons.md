---
id: REP-0021
context: Library
epic: REP
title: Evidence sites grow from published Lessons
status: done
type: edge
wave: null   # nothing waits for it; before agents propose (REP-0004)
branch: story/REP-0021-evidence-sites-grow-from-lessons
model_tier: top
paths:
  - crates/repertoire-core/**
  - crates/repertoire-wasm/**
  - edge/packages/repertoire/**
  - edge/workers/motif-repertoire/**
  - edge/workers/cadence/test/repertoire.test.ts
  - development/live/repertoire/**
  - development/scripts/environments/lib/repertoire.mjs
  - development/scripts/deploy/lib/repertoire-config-set.mjs
  - development/scripts/deploy/lib/dry-run.mjs
  - development/scripts/tests/**
  - development/runbooks/deploy.md
  - development/self-hosting.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - development/backlog/stories/REP-0020-source-labels-grow-from-lessons.md
  - development/backlog/pr-notes/REP-0020.md
  - GLOSSARY.md
depends_on: [REP-0020]
decisions: [D-06, D-344, D-345, D-347, D-348, D-349, D-352, D-450, D-451]
blocked_by_oq: []
acceptance:
  - "Given a Proposal with an Evidence link to a site that no published Lesson links to and the config doesn't name, when imported, then it is stored and marked, and is not refused for its site"
  - "Given a Proposal that links to new sites, when the Owner sees the approval form, then its first line says so (or says to check the boxes, when the Source label needs one too), and each new site has a box of its own, off at the start, that names it, with up to three known sites spelled close to it"
  - "Given that Proposal is approved with every box ticked, then later Proposals that link to those sites are not marked and need no extra box"
  - "Given a site that only non-public Lessons link to and the config doesn't name, when a Lesson that links to it is published as public or widened to public, then that site's own box is needed"
  - "Given the only Lesson that links to a site is withdrawn, then the site is new again unless the config names it"
  - "Given a site and the same name with www. in front, then they are one site, and a form shows it without the www."
  - "Given an empty library and a config with no evidence_hosts, when a Proposal with a new site is imported and approved, then it is published and the form names no close site"
  - "Given a Library config written before this story, when read, then it is accepted, its evidence_hosts are starting sites, and its four numbers change nothing; evidence_hosts and the four numbers may be left out"
  - "Given a config file that still holds one of the four numbers, when repertoire-config-set.sh judges it, then it says by name that nothing reads it"
  - "Given an import over 25 Proposals, or one that would pass 200 open Proposals, when it answers, then nothing is stored and it says the number"
  - "Given the largest import, with new sites, new labels and the most private terms, when imported, then it answers well within the time Cadence waits"
security:
  - "Given a new site whose name holds an xn-- label, is longer than a box can name, or ends in a name kept for special use or common on private networks, when imported, then it is refused, so a name in another script can't pass for a known site and a private machine's name isn't published (B23)"
  - "Given a new site whose name spells an instruction with hyphens or dots between its words, is a Tool's name, or spells a private term, also as one word, when imported, then it is refused by the same nets as a Theme (B23)"
  - "Given a new site that is one slip from a known one's name of six letters or more, or that holds the known one's main label (the name before the ending), also when only a subdomain of it is known, when the form or repertoire.proposal is shown, then the known one is named beside it"
  - "Given the publish box ticked and one site's box not, when the answer comes back, then nothing is published and the answer says why; the core refuses it, not only the Worker"
  - "Given a site that was known when a form was shown and is new when the answer comes back, in approving or in widening, then nothing is written"
  - "Given a form that was stored before this story, or one that named other sites, when it is answered, then no site counts as confirmed that it didn't name"
  - "Given a Proposal with a new site, when repertoire.proposals or repertoire.import answers, then the answer gives the link's place and the close known sites, never the new site's name (B23: lists show no proposed text)"
  - "Given any config, then private_terms and security_themes are still required, and no Tool can change them"
tasks:
  - "PR 1: Repertoire's four numbers are in code; REP-0020's form check is recorded"
  - "PR 2a: repertoire.proposal marks new sites - sites in use, closeness"
  - "PR 2b: new sites are confirmed when approving - the approval form and its boxes, the core's rule"
  - "PR 2c: the same when widening, and the lists"
  - "PR 3: new sites are allowed - shape, nets, optional starting sites, docs"
---

## Intent
The Owner adds Lessons that link to a new site by publishing them, with no setting to change and no deploy. A new site counts only once the Owner has ticked a box that names it and published the Lesson. The four numbers that no one needs to change per deployment stop being settings.

## Notes
- Step 2 of moving app settings out of the deploy config, in the order the Owner agreed on 2026-12-23; step 1 was REP-0020. Picks up FU-988.
- D-451 (mechanics PROPOSED) amends D-344, D-345, D-347, D-348 and D-349.
- `private_terms` and `security_themes` are safety checks and stay in the deployed config.

## Out of scope
Fetching a link, or checking what is behind it. Limits per page or path of a site. Caps for agents' own Proposals (REP-0004). Other Workers' timings and sizes.
