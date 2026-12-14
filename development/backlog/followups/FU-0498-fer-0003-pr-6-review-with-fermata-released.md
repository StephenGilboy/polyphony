---
id: FU-498
picked_up_by: "Before Fermata's next migration"
status: "closed"
---

FER-0003 PR 6 review: with Fermata released to staging, FU-440's real-D1 storage check (migrations' triggers hold) runs on no deploy, so a later migration that weakens a trigger reaches staging unproven. Run the check for the deployed Fermata on staging too, after its migrations (it is idempotent), and add a deploy-suite assertion.

Closed by `fix(FU-498)` (D-356): the check runs on every deploy after Fermata's migrations, in full on staging and schema only on production.
