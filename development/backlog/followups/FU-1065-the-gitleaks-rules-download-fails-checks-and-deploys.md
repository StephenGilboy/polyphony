---
id: FU-1065
picked_up_by: "Its own fix PR (a gate script, so the full gate)"
status: "done: this PR"
---

The gate's tools step downloaded gitleaks' default rules (`gitleaks.toml`) from `raw.githubusercontent.com`, which kept answering 503. The step gave up after 7 seconds, so the job failed before any test ran, and someone had to run it again: 7 runs of `check`, `deploy` and `drift` between 2026-12-25 and 2026-12-27. Take the rules from a source that can't fail that way, and wait longer for the other downloads. Never skip the secret scan because a download failed, and keep every sha256 check.
