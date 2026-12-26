---
id: FU-1035
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

In the first live run of the chat's evals (OVT-0014) some of the judge's controls came out wrong, so nothing the judge said counted, as planned. Why can't be told: `runs.json` holds the verdicts but not what the judge answered. Keep each question and raw answer there, and let the Owner ask the controls alone, so that a change to the judge can be checked without paying for a whole run. Take the two suggestions left from code review round 3 of PR 4 too, and use the chat's own rule for usage reports in place of the evals' copy. The same change lets a live run measure models that aren't on the chat's list yet, which FU-1037 needs, so that one run serves both.
