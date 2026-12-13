---
id: FU-470
picked_up_by: "FER-0004's release PR, after merge"
status: "closed: FER-0003 PR 6 releases Fermata to staging only (D-318, before Overture there); production is FU-476"
---

FER-0004 (D-256): the release PR. After a staging deploy of `main` shows FU-440's real-D1 check passed (read from the staging job's log), move `fermata` from `held.json` and its `prepare_storage` to `staging-only.json`, and add `development/live/fermata/index.mjs` re-exporting `scenarios` from `scenarios.mjs` (OPS-0003's `--select without-need:workers-dev` then runs them). Absorbs FU-471. Not before FER-0003 PR 4b gives staging `SIGN_IN_MAIL` and `SIGN_IN_SENDER`, or `fermata.sign-in-form` answers 503.
