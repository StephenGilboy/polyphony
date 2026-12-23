---
id: FU-841
picked_up_by: "A story after FUG-0015 opens Responses in production, and one after Antiphon's Triage runs there"
status: "open"
---

An eval score is a signal, not a promise: models can do better on an eval than on matching real decisions. Once FUG-0006 and Antiphon triage run in production, give the Owner a periodic random sample of real Dispositions and Triage results to label (no sender identity shown beyond what the Owner already sees), and report the agreement next to the eval set's score; a gap past a set margin opens a follow-up. Source: 2026-12-21 research refresh (OpenAI, Eval-production behavior gaps in agent safety, 2026-11-03).

Checked against `main` at d5cfd01 (2026-12-23): waits. Neither moderation nor Triage runs in production, so there are no decisions to sample.
