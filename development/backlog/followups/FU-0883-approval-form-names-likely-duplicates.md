---
id: FU-883
picked_up_by: "The next Repertoire story that changes the approval form"
status: open
---

The approval form never names a Proposal's likely duplicates; only `repertoire.import` and `repertoire.proposals` do. So the warning is missing at the moment the Owner ticks, for example when the same text was imported again after its Lesson was published (found in FU-881's code review). Show them in the form. Two gaps go with it, both because the search runs once, at import: a Proposal imported before the matching Lesson was published is never flagged later, and only the best three matches are compared, so Lessons whose titles match better can push out an identical one.
