---
id: PLAT-0016
context: Platform
epic: PLAT
title: The local gate has a time limit and a progress signal, and logs every run
status: done
type: platform
wave: 9
branch: story/PLAT-0016-local-gate-time-limit
model_tier: mid
paths:
  - development/scripts/local-gate.sh
  - development/scripts/lib/local_gate.py
  - development/scripts/tests/local-gate/**
  - development/runbooks/local-gate.md
  - development/runbooks/README.md
  - development/implementer-brief.md
  - AGENTS.md
  - development/backlog/stories/PLAT-0016-local-gate-time-limit.md
  - development/backlog/plans/PLAT-0016.md
  - development/backlog/pr-notes/PLAT-0016.md
  - development/backlog/readiness.md
depends_on: [PLAT-0002, PLAT-0008, PLAT-0009, PLAT-0012, PLAT-0013, PLAT-0014]
decisions: [D-21]
blocked_by_oq: []
acceptance:
  - "Given a gate run that prints nothing and uses almost no CPU for the stall limit, when the watchdog sees it, then it stops the whole run and exits with a stalled result that names the step it was on"
  - "Given a gate step that prints nothing but keeps the CPU busy (a long compile), when the stall limit passes, then the run goes on"
  - "Given a run that passes its overall time limit, when the watchdog sees it, then it stops the run and exits with a timed-out result"
  - "Given a running gate, when anyone asks for its status, then they see the step, the minutes so far and the time of the last progress"
  - "Given a gate whose session was suspended and killed, when anyone asks for its status after, then they see that it died and when it was last alive, not that it is still running"
  - "Given any run that ends (passed, failed, stalled, timed out), then one summary line records its mode, minutes, result, head commit and step, ready to paste into the PR notes"
  - "Given a second gate started while one runs in the same tree, then the second refuses at once"
security:
  - "Given the watchdog stops a run, then it stops every process the run started and leaves no gate process behind"
  - "Given a run that stalled or timed out, then its result is never a pass"
tasks:
  - pure watchdog rules (stalled, timed out, dead) in lib/local_gate.py
  - local-gate.sh wraps check.sh with a heartbeat file, a run log and --status
  - AGENTS.md step 5 and the PR notes' "Local gate runs" lines
---

## Intent
Agents run the full gate in their own session before pushing. A run takes 30 to 40 minutes there, and one stalled overnight with nothing to flag it, so a thread sat idle until morning. Give the local gate a time limit and a progress signal so a stall or a silent death turns into a visible failure within minutes, and log every run so its effect, and PLAT-0017's, can be measured.

## Notes
**Baseline:** local runs were never logged. One known overnight stall (hours undetected), plus silent deaths when an idle cloud container suspends (the log just stops). See the private lessons folder (`three-changes-measure/`).

**Metric:** time to detect a stall or death (last progress to a failure someone sees), and stalls per 100 runs. PLAT-0017 changes run length, not how long a hang goes unseen; PLAT-0015 doesn't touch the gate.

**Ships before PLAT-0017,** so its run log measures the full gate's minutes before PLAT-0017 switches the default.

## Out of scope
Making the gate faster (PLAT-0017). CI's own timeouts (`check.yml` already has job limits). Retrying a stalled step by itself.
