---
id: FU-855
status: "open: since #471 and FU-867 this scenario no longer bundles the real Workers, so it can't hang there; `domain-imports.mjs` still runs in the `edge-lint` step and two scenarios with no time limit of its own, and the hang's cause isn't known"
---

2026-12-21: `main`'s check on 7d3d59e (run 50913591809, attempt 1, `suites (3)`) failed because `gate.test.sh`'s `security_given_domain_code_planted_in_a_tracked_node_modules_or_an_upper_case_extension_when_the_gate_runs_then_it_fails` printed its last Then line and hung until `GATE_UNIT_TIMEOUT`: "timed out after 1200s (GATE_UNIT_TIMEOUT); its process group was killed". The same tree passed pull request CI (#452) and the re-run.

The cause isn't known. A likely one: the edge-lint step runs `development/scripts/edge/domain-imports.mjs`, and a CAD-0007 review on 2026-12-20 saw that process idle (futex wait, 13 minutes or more) in another `security_given_domain_code_...` scenario under a full local gate. Find what keeps the process from ending, and give the script its own time limit that names the Worker it was on, so a hang costs minutes and says where. Done when the cause is fixed, or the limit is in and the scenario has a run of green on `main`.
