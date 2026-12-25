---
id: FU-1017
picked_up_by: "A PLAT story (it changes the gate's own scripts)"
status: "open"
---

The planner's drift test (`affected/affected.test.sh`) reads every crate's and edge package's files and refuses a line that names a repository folder in a way `affected.py` can't follow. A change to a Worker's test plans that package's own checks and no script suite, so the drift test doesn't run for the one change that can break it.

FU-1004's PR (#620) had this. Its new test in `edge/workers/overture/test/node/` named `development/scripts/check.sh` inside a longer text. The local gate and pull request CI were green and two review rounds passed. It failed only when CI ran that suite on a later head. Merged as it was, it would have failed on the next full or targeted run instead, in someone else's pull request or in the nightly.

Run the drift test for any change it can judge: a changed or added file of a crate or an edge package, not only release files and runbooks. The one scenario took about 10 s in a cloud container, and the whole suite about 90 s, so running the scenario alone may be enough. Done when a pull request that only adds such a line to a Worker's test fails its own checks, locally and in CI, and a document-only change still runs no more than today.
