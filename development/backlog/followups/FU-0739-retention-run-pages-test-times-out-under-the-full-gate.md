---
id: FU-739
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

FER-0010 (CAD-0005 PR 1a's local gate, 2026-12-16): Fermata's `retention_run.test.ts` case "a run judges at most SUBJECT_PAGES_MAX pages" writes SUBJECT_PAGES_MAX × SUBJECT_BATCH Subjects and runs three retention passes. It takes about 2 s alone but passed the 5 s default under the full gate's parallel edge tests, twice in a row. Give that one case its own 30 s timeout, as #222 did for Tonic's slow cases.
