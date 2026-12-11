---
id: PLAT-0013
context: Platform
epic: PLAT
title: Scripts a person runs end with a result they can't miss
type: platform
wave: 9
branch: story/PLAT-0013-human-run-script-results
model_tier: mid
paths:
  - development/scripts/lib/human-result.sh
  - development/scripts/lib/human-result.mjs
  - development/scripts/bootstrap/**
  - development/scripts/tests/bootstrap/**
  - development/scripts/infra/access-token.sh
  - development/scripts/infra/access-rotate.sh
  - development/scripts/tests/human-result/**
  - development/runbooks/bootstrap.md
  - development/runbooks/staging-access.md
  - development/runbooks/staging-mail-capture.md
  - AGENTS.md
  - development/backlog/followups.md
  - development/backlog/stories/PLAT-0013-human-run-script-results.md
  - development/backlog/plans/PLAT-0013.md
  - development/backlog/pr-notes/PLAT-0013.md
  - development/backlog/readiness.md
depends_on: [INFRA-0004, PLAT-0011, PLAT-0012]
decisions: [D-104, D-281]
blocked_by_oq: []
acceptance:
  - "Given a script the Owner runs by hand (the bootstrap first), when it finishes, then its last lines are a summary that starts with OK or FAILED in capitals, says what changed or that nothing changed, and, on failure, numbers every problem with what to do about it"
  - "Given a terminal, when the summary prints, then OK is green and FAILED is red and bold; given NO_COLOR, a pipe or CI, then the same words print without colour codes"
  - "Given a refusal, when the script exits, then the exit code is not 0 and the summary is the last thing printed, after any detail"
  - "Given a problem that is the repository's fault (a wrong spec, a bug), when the summary names it, then it says so and that the Owner has nothing to change, rather than reading like a missing permission"
  - "Given a run with nothing to do, when it finishes, then the summary says OK and that nothing changed"
  - "Given every runbook step that runs one of these scripts, when the step is read, then it says which summary line means the step is done"
security:
  - "Given a summary, when it names a problem, then it never prints a secret, token, email address or account id (the existing redaction rules hold for the summary too)"
tasks:
  - Survey which scripts the Owner runs by hand (bootstrap, access-token.sh, access-rotate.sh, the screen-reader setup CLI, any runbook step) and how each ends today.
  - One small shared helper for the summary (shell and Node), with tests for colour, NO_COLOR and pipes.
  - Use it in the bootstrap first, then the others; runbooks name the line to look for.
  - Add the habit to AGENTS.md's "Habits that save a round trip".
---

## Intent
Stephen runs the bootstrap and a few other scripts himself, often at the end of a long day. On Dec 11 a safe refusal ("nothing was changed: Email Sending Write (zone)") looked like every other line, so he reported a successful run, and the message read like a permission he lacked when the fault was the repository's spec (D-316). A script made for a person should end with one result that can't be missed, OK or FAILED, and say plainly what to do and whose problem it is.

## Interface
A last block like:

```
FAILED: the bootstrap changed nothing.
  1. Email Sending Write: our token spec asks for it at zone scope, but Cloudflare offers it at account scope. This is a repository bug; nothing for you to change. Wait for the fix, then run again.
```

## Notes
- Lesson LRN-0035 (private learnings log). D-316 (proposed in the token-scope fix PR) is the Dec 11 case.
- Keep it small: one helper, no new dependency, colours only on a TTY, `NO_COLOR` respected (no-color.org).
- The bootstrap already lists every pre-flight problem at once (FU-560, #71); this story is about how the end of the run looks and reads.

## Out of scope
CI logs and scripts only agents run (their exit codes already gate). Changing what the scripts check.
