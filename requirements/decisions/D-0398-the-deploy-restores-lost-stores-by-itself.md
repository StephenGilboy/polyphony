---
group: "2026-12-22 Backups and restore (OPS-0005)"
---

### D-398 The deploy restores lost stores by itself, and never what was ended [PROPOSED 2026-12-22 by OPS-0005; amends D-374; reads D-46, D-47, D-360]
1. **Reinstalling is the restore.** When the normal deploy finds a store that is empty and isn't the one the copy names, it loads that component's newest usable copy before migrations and gives the new Worker its old keys back. The Owner sees what is lost and each copy's time before the usual production approval; nothing else is asked.
2. **Never over live data.** The deploy doesn't restore into a store that has anything in it, except to finish a restore it had started. Going back on purpose is a separate command for one component, behind the same approval, which copies the present state first so it can be undone.
3. **Never a silent fresh start.** For a component known to have had copies, a lost store with no usable copy stops the deploy before anything is written. Starting empty is then the Owner's explicit choice.
4. **What was ended stays ended.** No Grant is restored: Lockdown is turned on after the load, which ends every older Grant (D-360), and stays on until the Owner clears it. An authenticator, starting secret or backup code replaced since the copy stays dead. If that can't be known, the Owner's factors are closed, and the bootstrap reset is the way in.
5. **Amends D-374.** `OWNER_TOTP_KEY` can now come back with its data, so losing the Worker no longer means a reset. Rule 4's fail-closed answer is used on purpose, by adding an enrolment that nothing opens.
*Why:* a reinstall that comes up empty with new keys looks healthy and is the worst outcome, because the old signed data can then never be used.
*Rule 4 changed, 2026-12-28 (OPS-0005 PR 7; the Owner chose it on 2026-12-29):* it said that Lockdown goes off again if it was off in the copy and in the safety log. The log can lack the press that matters most: a press reaches it only after the database, one from the terminal up to an hour later. An Owner who presses the panic button and loses the database minutes later would have had Lockdown quietly turned off again.
*Cost of that:* after every restore of Fermata's database, nobody can connect, the chat is closed, the home page shows its built-in text and the site's other Pages are paused until the Owner clears Lockdown, with one command or on the Grants page. On staging the live checks fail until then, which holds production's next release.
*Alternatives:* a separate restore command only (it has to be remembered on the worst day); restoring Grants too (would bring back access that was revoked after the copy).
