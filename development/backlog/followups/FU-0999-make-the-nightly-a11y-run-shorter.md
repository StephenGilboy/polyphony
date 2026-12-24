---
id: FU-999
picked_up_by: "The next ACC story, or when a nightly a11y run passes 38 min"
status: "open"
---

FU-340 raised the nightly a11y job's limit from 30 to 45 minutes; it didn't make the run any shorter. A full run now takes about 33 minutes on a slow runner: 10 for the testkit's own fixtures, then about 21 for Fermata, with Overture beside it on the same four cores for the first 14. Every new page adds checks in three engines (Overture went from 107 to 169 between Dec 22 and Dec 24). Make the testkit's defect fixtures cheaper first, since that saves runner minutes too. Splitting the job by engine or package saves only waiting time, repeats about 1.5 minutes of setup in each job, and needs `check.sh`, `gate.test.sh` and the workflow changed together.
