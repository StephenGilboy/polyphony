---
id: FU-960
picked_up_by: "Its own fix PR, after FU-886"
status: "done (fix PR: a listed folder, a copy and a glob count as reads)"
---

Found by FU-886's code review. `affected.py` counts a file as read by the gate's scripts when a script names its path. It misses these reads, for an edit as much as for a deletion, so the suite doesn't run in either plan until the nightly run or the run before production:

- **A folder that a test lists.** `deploy/unit/fugue.test.mjs`, `deploy/unit/repertoire-storage.test.mjs` and `lockdown.test.sh` list a Worker's `migrations/`. With a new table in Fugue's migrations, the deploy test that compares its lists with them fails, and neither plan runs it. Deleting Fermata's `0011_lockdown.sql` breaks the lockdown suite the same way.
- **Files the gate suite names under its copy of the repository.** `gate.test.sh` names `scope_claims.schema.json`, `scope_claims.ts` and `facts_wire.ts` after `$ws/`, and Tonic's `json.ts` by package name.
- **A file found by a glob.** `runbook-check.test.sh` finds FU-152's file that way. Deleting it fails the suite, and the plan calls the change docs only. `ACCEPTED_SUITE_READS` still gives the reason for the old single `followups.md`.

Make a change to any of these run the suite that reads it, in both plans, with a scenario for each. The reviewer searched the scripts' text and didn't trace the suites, so look for more reads of these kinds first.
