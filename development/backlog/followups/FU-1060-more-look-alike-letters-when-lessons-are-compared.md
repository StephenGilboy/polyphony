---
id: FU-1060
release: REP-0004
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

The fold that compares Lessons (`crates/repertoire-core/src/fold.rs`) lists Cyrillic, Greek, accented and full-width letters. It doesn't list mathematical letters, small capitals, circled letters or Cherokee, so an import that copies an agent's Proposal in those letters is neither refused nor called close to it (REP-0004, code review round 1 of PR 3). Widen the table from Unicode's own data, before `repertoire.propose` opens in production. No key of an agent's Proposal is stored there before that, so nothing has to be migrated.
