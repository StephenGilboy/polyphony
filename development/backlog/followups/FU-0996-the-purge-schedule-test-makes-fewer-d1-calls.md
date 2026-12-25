---
id: FU-996
picked_up_by: "Its own fix PR"
status: "done (fix PR: every mix of dates is a row of its own, stored at once and read in batches)"
---

The Antiphon test that holds the SQL to antiphon-core's `deletion_day` made two D1 calls, one after another, for each of 2,478 mixes of dates. In CI that took 8 to 14 s of its 20 s limit, and once more than 20 s, which failed a pull request that didn't touch it (#613). It now makes a dozen or so calls for the same mixes.
