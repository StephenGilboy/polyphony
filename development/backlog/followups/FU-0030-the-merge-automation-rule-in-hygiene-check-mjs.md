---
id: FU-030
picked_up_by: "Next story touching the hygiene check (INFRA-0004 edits it for FU-028)"
status: "closed: INFRA-0004 joins continuation lines and adds `--input` review bodies, `query=@file`, `hub merge`, and the deployment-approval, environment-write and collaborator-write calls; names built from shell variables remain a tripwire's limit"
---

The merge-automation rule in `hygiene-check.mjs` is a tripwire: it misses line continuations (`gh pr review 1 \` then `--approve`), bodies read with `--input` from files the run didn't write, `query=@file`, `hub merge`, and names built from shell variables. Join continuation lines before matching and add those forms. PLAT-0004 added the name `review-and-merge` to the tripwire; a script a step runs is still not read. Backstops: `ALLOWED_USES`, read-only PR tokens, Actions can't approve PRs.
