---
id: FU-081
picked_up_by: "OVT-0007 (FU-481), before Overture's first deploy"
status: "done: OVT-0007 PR 3 (live scenarios `routes.<env>-overture-outside-exact`: each exact path plus x or /, none routed, reaches no Worker on staging and production; the rows themselves are `routes.<env>-overture-*`)"
---

INFRA-0001's route table gains Overture's rows from D-80 (`/` exact, `/connect*`, `/chat*`, `/llms.txt`, `/.well-known/ai-catalog.json`), and the spike's check proves the exact `/` route catches no other path. OVT-0001: the rows are in, plus `/index.md` (D-260); the live proof is FU-481's.
