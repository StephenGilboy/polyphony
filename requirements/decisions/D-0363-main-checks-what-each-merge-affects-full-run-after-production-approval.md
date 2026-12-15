---
group: "2026-12-15 Merge and local gate speed"
---

### D-363 main's check covers what each merge affects; the full run is nightly and after the production approval [PROPOSED 2026-12-15; written by PLAT-0018; asked for by Stephen 2026-12-15; narrows D-270's "main runs everything"; amends D-171's approval step]
- **Each push to main** is planned like a pull request: the previous main commit's `affected.py`, against that commit. A merge that changes the gate's scripts, a lockfile, infra or a workflow still runs everything. Staging deploys after this affected-only check, so the full run gates production, not staging.
- **Full runs:** nightly on main (`schedule`), on demand (`workflow_dispatch`), and on the exact commit of every production deploy.
- **Production:** the Owner approves the deploy run's `full-check` job, in the secret-free `production-gate` environment. That job finds a passed full `check.yml` run on the deployed commit, or starts one and waits for it. A run counts only if all of these hold: `check.yml` on `main` in this repository; triggered by a push, the schedule or a manual run; its own `gate-plan` record says full. The job fails closed otherwise. `production` needs it, and production keeps its branch rule; its required reviewer moves to `production-gate`, so there is still one approval. Only `full-check` holds `actions: write`, and it holds no secrets.
*Why:* every merge ran every script suite (33 to 39 runner-minutes, 7 to 10 minutes per push, Dec 14 to 15) though most merges touch only code. Stephen asked for affected-only main CI with a full run before production, triggered by his approval rather than by every merge (Dec 15 cards).
*Alternatives:* a full run in every deploy run (still once per merge); a full run only nightly, with production trusting the last nightly (it may not be on the deployed commit); keep D-270 as it is (the cost above).
