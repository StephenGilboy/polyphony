---
id: FU-862
picked_up_by: "Its own fix PR"
status: "done (fix PR: scratch copies leave out target/gate/local)"
---

`gate.test.sh`'s `repo_copy` gives each scenario a scratch copy of the repo, `target/gate` included, so its steps find the fetched tools. `local-gate.sh` writes its run log and record to `target/gate/local`, inside that folder, while the `suites` step runs. When a write landed during a copy, `tar` stopped with `tar: gate/local: file changed as we read it` and the scenario failed before it checked anything. Any scenario that makes a copy could fail this way, and only under `local-gate.sh`; CI runs `check.sh` directly.

It is in the PR notes of ANT-0003 (2026-12-18), FUG-0005 (2026-12-19) and CTR-0010 (2026-12-20), and hit FUG-0014's gates (2026-12-21 and 22). Each time the scenario passed when run again alone.

The fix leaves `target/gate/local`, and only that folder, out of the copy. Done when merged.
