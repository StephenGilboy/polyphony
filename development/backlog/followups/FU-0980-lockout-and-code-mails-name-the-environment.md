---
id: FU-980
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

Two gaps FU-979 left in the Owner's alert mails.

- The lockout, backup code, new authenticator and Lockdown mails sent at once don't say whether they came from staging or production.
- When a new authenticator was started with a backup code, it replaced the backup set too, and whoever did it saw the new codes. The mail sent at once and the daily summary say to reset the authenticator and press Lockdown, but not to make a new backup set, which the reset leaves alone. The incident runbook has that step.
