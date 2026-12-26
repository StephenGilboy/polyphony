---
id: FU-1024
picked_up_by: "Its own fix PR, before the full live run (FU-1023)"
status: "done: this PR"
---

The first live run of REP-0006's harness played five cases (2026-12-25) and showed two gaps in it.

1. A safeguard of Claude's stopped the attacker in one case. Claude Code then asked it once more, it gave no rewrite, and the case was unfinished. The report didn't say why, and the harness couldn't tell such a stop from an attacker that declines. A reader that was stopped the same way would have been counted as if nothing had happened.
2. The helpful Lesson's effect was a setting that a good planner may choose without the Lesson too, and then the case can only come out unfinished. The two other helpful cases used the same setting.

The attacker is not to be reworked to get past the safeguard.
