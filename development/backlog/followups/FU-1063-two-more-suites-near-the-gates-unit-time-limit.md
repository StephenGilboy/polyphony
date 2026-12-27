---
id: FU-1063
picked_up_by: "Its own fix PR (a gate script, so the full gate)"
status: "open"
---

In a full local gate on 4 cores (FU-1059, 2026-12-27), `deploy/state-rotate.test.sh` took 910 seconds and `deploy/deploy.test.sh` 801 as single units, out of the 1,200 one unit may take. They grow the same way the merge suites did. The whole run took 62.7 minutes, out of the 75 the watchdog allows. When one of the two passes about 1,000 seconds, add it to `SUITES_BY_SCENARIO` in `development/scripts/check.sh`, with a `--list`. First check that its scenarios can run side by side in one tree: `deploy.test.sh`'s have clashed when run that way (PLAT-0023's notes). Splitting them doesn't make the whole run shorter by much; fewer `git` calls would, because each read takes about 60 ms in an agent session.
