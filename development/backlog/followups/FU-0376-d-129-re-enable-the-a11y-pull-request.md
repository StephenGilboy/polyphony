---
id: FU-376
picked_up_by: "OVT-0001 (when it serves real pages) OVT-0001 serves its page but leaves this to Stephen's answer on its PR (Q2: a separate chore PR right after it merges, or nightly until OVT-0007)."
status: "open"
---

D-129: re-enable the a11y pull-request job and the screen readers when Overture serves pages. Move the a11y job from `.github/workflows/a11y-nightly.yml` back into `check.yml` (pull requests with D-127's skip, and pushes to `main`, with its reviewer uploads; `check` needs it again) and delete `a11y-nightly.yml`; put back `screen-readers.yml`'s `pull_request` paths (listed in its header) and `screen-readers-nightly.yml`'s schedule (`'23 3 * * *'`) and its report job's `issues: write`; restore the matching assertions in `tests/gate/gate.test.sh` (`check_ci_workflow`) and `tests/workflow-policy/screen-readers.test.mjs`. FU-375's first-nightly check then applies. The policy needs no change.

`/accessibility` (ACC-0005) says that the checks run every night, and a test holds that to `a11y-nightly.yml`. Whoever deletes or moves the workflow changes the page's words and its link to the runs in the same PR.
