---
group: "2026-12-23 Approving plug-in Motifs (FER-0020 to FER-0023)"
---

### D-417 How an update waits, installs, is skipped and is undone [PROPOSED 2026-12-23; written by FER-0022; Stephen chose automatic updates after a wait per Motif on 2026-12-22]
- **The wait starts when the Owner has been told:** when Fermata's email about that version was accepted for sending, never at the date GitHub gives, which the author can influence. No email, no install; a failed one is tried again on the next run. Each version waits its own days. When several are due, the newest installs. A Motif that waits 0 days sends no email and installs at the next run.
- **Right before anything new is approved**, by the hourly run or by the Owner's code, Fermata asks GitHub again: the same repository and owner, the release still there, the same fingerprint. If GitHub doesn't answer, nothing changes, and the approved version carries on.
- **A withdrawn version never installs.** A skipped one doesn't install by itself; the Owner can still install it with a code.
- **Starting updates again never releases a backlog.** After a pause, a Lockdown, or a time without automatic updates, the first look at GitHub marks every newer version it finds as skipped. Only versions published after that wait and install. The pages say so and name them.
- **Lockdown stops every added Motif**, and clearing it doesn't start them: each one starts with a code (D-419).
- **Asking for more** leaves the approved version running. The page shows only what is new and what stays the same, with "Allow and update" and "Stay".
- **Going back** returns to a version the Owner approved before, or that installed itself and ran. It doesn't ask GitHub, because its contents were approved by fingerprint and its source may be gone. It skips the version left behind and any between, and turns automatic updates off for that Motif. Turning them on again takes a code.
- **Never** means that new versions show on the Motif's page and nothing more happens.
- **The email** holds the Motif's approved name in quotes, the approved repository name, the version, the day it installs, which files changed, links, and that the source may not be what was built (FU-914). It holds no word of the author's that the Owner hasn't approved.
- **One email a day for each Motif at most**, whatever is published. It is about the newest version; older ones the Owner wasn't told of give way and are never installed by themselves. One that was announced never gives way, so steady publishing can't push it out.
- **These emails are apart from the Owner's alarms.** They never open, use or wait for the window that groups alerts about sign-ins (D-34).
*Why:* a taken-over account is usually noticed within days. The wait buys those days without asking the Owner to read every update, and it is worth nothing if they were never told. For a private Motif nobody else would notice, so there the email is the whole defence.
*Alternatives:* start from GitHub's date (backdated, it skips the wait) or from the first look (a lost email would then cost the whole wait); restart one shared wait at every new version (an author who publishes often would never update); give a backlog new waits after a pause (a Motif that waits 0 days would install it within the hour); stop the Motif until the Owner answers (Chrome disables an extension that asks for more, which pushes people to say yes to get it back).
