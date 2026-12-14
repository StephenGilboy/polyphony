---
group: "2026-12-14 Security audit launch gaps"
---

### D-356 The storage check runs on every deploy of a Worker that has one: in full on staging, schema only on production [PROPOSED 2026-12-14; written by FU-498 from the Dec 14 security audit; amends D-256's second bullet]
- A deployed Worker that has a storage check (today Fermata's FU-440 check, `development/scripts/deploy/checks/fermata-d1.mjs`) runs it after its D1 migrations and before any Worker deploys, on every deploy, not only while it is held with `prepare_storage`. A problem, or no check wired, stops the job before any deploy, as a failed migration does.
- On staging the check runs in full: every trigger and index exists, and the synthetic rows prove the triggers refuse what they must. It is idempotent, so after its first run on a deploy it adds nothing.
- On production it runs schema only: one `SELECT` from `sqlite_master`, every trigger and index must exist, and nothing is written, so production never holds synthetic rows.
- Held Workers with `prepare_storage` keep D-256's full check on staging.
*Why:* once Fermata was released to staging (D-318) it left `prepare_storage`, so the check ran on no deploy; migrations 0005 to 0008 reached staging without it, and a later migration that dropped or weakened a trigger would have reached production unproven. Append-only and single use are storage-level security rules (D-245).
*Alternatives:* run it only when a migration file changed (a failed check followed by a re-run of the same commit would skip it, and CI's depth-1 checkout can't diff); full check on production too (writes synthetic rows into production's Audit log); a separate scheduled job (a bad migration would already be live by the time it ran).
