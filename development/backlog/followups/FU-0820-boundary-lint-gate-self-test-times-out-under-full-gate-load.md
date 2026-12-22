---
id: FU-820
picked_up_by: "A gate fix (PLAT)"
status: "done (fix PR: the self-test no longer bundles the real Workers)"
---

REP-0003 (PR 3 and PR 4, 2026-12-20): the gate self-test `gate.test.sh given_domain_code_that_imports_the_shell_a_platform_or_an_sdk_when_the_gate_runs_then_the_boundary_lint_fails` hit its 1,200 s unit timeout (`GATE_UNIT_TIMEOUT`) under the full local gate's parallel load twice in two runs (PR 3 at e627953, PR 4 at d7b41c9). Run alone on the same heads it passed in 280 s and 326 s. It runs the domain-import check over every Worker in a scratch copy, so its cost grows with each Worker added (Repertoire is the latest), and a full run now fails on it often enough that each builder has to re-run it by hand and explain the red line.

Fix candidates: point the self-test at a scratch copy holding one or two fixture Workers instead of every Worker; or run it outside the parallel suites (or with its own longer timeout) and record why; either way a test that the boundary lint still fails on a planted import.

Done by the first candidate, in a smaller form: the scratch copies keep every Worker's source but not its `wrangler.jsonc`, so the resolving domain-import check, which this self-test does not cover, has no Worker to bundle. The time limit is unchanged.
