---
group: "2026-12-23 Approving plug-in Motifs (FER-0020 to FER-0023)"
---

### D-417 How an update waits, installs, is skipped and is undone [PROPOSED 2026-12-23; written by FER-0022; Stephen chose automatic updates after a wait per Motif on 2026-12-22]
- **The wait starts when Fermata first sees the version**, never at the date GitHub gives, which the author can influence. Each version waits its own days. When several are due, the newest installs.
- **Right before installing**, Fermata looks again: the release is still there with the same fingerprint, it still asks for nothing more than what is approved now, and the Motif isn't paused. If GitHub doesn't answer, nothing installs, and the approved version carries on.
- **A withdrawn version never installs.** A skipped one doesn't either.
- **Lockdown stops updates.** When it is cleared, every waiting version's wait starts again from that moment.
- **Asking for more** leaves the approved version running. The page shows only what is new and what stays the same, with "Allow and update" and "Stay".
- **Going back** returns to a version the Owner approved before, or that installed itself and ran. It turns automatic updates off for that Motif, so the version he left doesn't come back in the night. Turning them on again takes a code.
- **Never** means that new versions show on the Motif's page and nothing more happens.
- **The email** holds the Motif's approved name, the repository, the version, the day it installs, which files changed, and links. It holds no word the Owner hasn't already approved. An author who publishes many versions at once causes one email, not many.
*Why:* a taken-over account is usually noticed within days, and by others first. The wait buys those days without asking the Owner to read every update.
*Alternatives:* start from GitHub's date (backdated, it skips the wait); restart one shared wait at every new version (an author who publishes often would never update); stop the Motif until the Owner answers (Chrome disables an extension that asks for more, which pushes people to say yes to get it back).
