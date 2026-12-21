---
id: FU-856
status: "open"
---

2026-12-21: `main`'s check on 7d3d59e (run 50913591809, attempt 1, `suites (5)`) failed in `deploy.test.sh`'s `security_given_the_staging_job_then_its_reachability_step_probes_each_worker_s_workers_dev_host_and_preview_url_with_the_subdomain_masked`. In its second half (each workers.dev host answers), `staging.sh` printed "infra: static checks passed", then "staging: the plan failed; nothing applied or deployed", so the scenario failed with "not named". The first half, the same deploy against the same stub tofu, had just passed. The same tree passed pull request CI (#452) and the re-run.

The log doesn't say why the plan failed: nothing is printed between the two lines. `infra-plan.sh` names most of its failures, but this one left it silently. Make every failing exit say which command failed and its status (never its output, which can hold secrets), then look for a race or a closed pipe under `pipefail`, as in FU-737. Done when the cause is fixed, or the next failure names it.
