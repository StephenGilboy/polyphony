---
id: FU-1028
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

OPS-0005's PRs 4 and 5 left three entries for `development/scripts/backup/started.json`, each due after an environment's first good night: `production` on `nightly`, and `staging` and `production` on `backblaze`. Until an environment is listed, losing all its copies can look like never having started. The daily check goes red until it is listed, two days after it starts. PR 5's last review also found `restore.md` wrong about a `--rotate` that stops at its first step.
