---
id: FU-008
picked_up_by: "Next story that changes the secrets step (INFRA-0004 owns `development/scripts/tests/gate/**`); PLAT-0003 left it, as it touches only the step list"
status: "open"
---

Binary files added and removed within a branch aren't checked: run the binary check over every file touched in `base..HEAD`, not only HEAD. Squash-merge keeps them off `main`, but the blob is still pushed to GitHub.
