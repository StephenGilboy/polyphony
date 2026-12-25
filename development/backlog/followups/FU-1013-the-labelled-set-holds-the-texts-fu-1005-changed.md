---
id: FU-1013
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

FU-1005 changed how the word rules read some texts. Its own tests cover that, but the labelled set (`crates/repertoire-core/tests/poisoning/cases.json`, REP-0006) didn't have those texts, so the published rates didn't show the change. Add them, and the honest line that is now refused.
