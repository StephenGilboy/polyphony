---
id: FU-856
picked_up_by: "Its own fix PR"
status: "done (fix PR: tofu's CLI config is checked under its own name, then moved into place)"
---

2026-12-21: `main`'s check on 7d3d59e (run 50913591809, attempt 1, `suites (5)`) failed in `deploy.test.sh`'s `security_given_the_staging_job_then_its_reachability_step_probes_each_worker_s_workers_dev_host_and_preview_url_with_the_subdomain_masked`. In its second half (each workers.dev host answers), `staging.sh` printed "infra: static checks passed", then "staging: the plan failed; nothing applied or deployed", so the scenario failed with "not named". The first half, the same deploy against the same stub tofu, had just passed. The same tree passed pull request CI (#452) and the re-run.

The cause: every infra script calls `infra_tofu_env` (`development/scripts/infra/lib/tofu-env.sh`), which emptied and rewrote one shared file, `target/tofu/cli.tfrc`, then checked it. `infra.test.sh` was running beside `deploy.test.sh` in that job, on the same tree. When one suite's script emptied the file between the other's write and check, the check failed. The function threw that check's output away and ran it again to show it; by then the file was whole, so the second run printed "infra: static checks passed" and the function failed without a reason. That line in the log is the proof: in `infra-plan.sh` only the second run can print it.

The fix writes and checks the config under a name of its own, moves it into place whole, and prints what the one check said. Done when merged.
