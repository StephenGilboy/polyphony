---
id: FU-936
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

The incident pages for an account takeover started with a step that needs an authenticator or backup code. `development/scripts/lockdown/lockdown.sh` turns Lockdown on without one, so it comes first, securing the inbox comes straight after, and steps that need a code come later. `development/runbooks/lockdown.md` puts the terminal command first and says what it needs and what it doesn't cover. Every other runbook that sends the Owner to Lockdown points at the same command.
