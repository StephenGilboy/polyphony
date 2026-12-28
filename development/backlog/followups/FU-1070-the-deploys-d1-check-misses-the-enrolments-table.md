---
id: FU-1070
picked_up_by: "The next change to `development/scripts/deploy/checks/fermata-d1.mjs` (Stephen merges that folder; FER-0013's PR 3 is the next one planned)"
status: "done: FER-0013's PR 3"
---

The deploy's check of Fermata's real database (`fermata-d1.mjs`) names every trigger and index it expects, and doesn't name the ones migration 0013 made for the Owner's authenticator setups. If one were missing on staging or production, no deploy would say so. Fermata's own tests list the triggers, on a local database only.

Add the three triggers (`owner_totp_enrolments_born_pending`, `owner_totp_enrolments_fixed`, `owner_totp_enrolments_no_delete`) and the two indexes (`owner_totp_enrolments_one_live`, `owner_totp_enrolments_by_owner`), and raise the counts in the check's comment and its unit test. Found while building FER-0013's PR 2a.
