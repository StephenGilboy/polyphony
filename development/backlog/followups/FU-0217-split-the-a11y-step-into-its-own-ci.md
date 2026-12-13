---
id: FU-217
picked_up_by: "INFRA-0004 (owns the workflows and `development/scripts/tests/gate/**`)"
status: "closed: INFRA-0004 runs a11y in its own CI job, and the nested suites scenario no longer re-runs it"
---

Split the a11y step into its own CI job. After ACC-0001's code review round 1 (19 defect fixtures), `check.yml`'s one job took 26 min 28 s on 19f2d07 against its 30-minute limit: the a11y step runs twice (395 s in `unshare -rn check.sh --after-fetch` and 393 s again in `suites`' nested offline scenario), with tools 86 s, infra 100 s + 106 s and suites 900 s. A job of its own for `--only tools --only a11y` (offline in `unshare -rn`), with `suites` no longer re-running a11y in the nested scenario or running it once there with fewer fixtures, keeps the main job well under the limit as page stories add registry entries.
