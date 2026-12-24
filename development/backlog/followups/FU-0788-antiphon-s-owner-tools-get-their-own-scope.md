---
id: FU-788
picked_up_by: "ANT-0006"
status: "done: this PR"
release: ANT-0009
---

Dec 19 security review: every current Antiphon Tool sits under `antiphon:send`. When Owner Tools (triage, marking senders) are added, each needs its own Owner scope and an exact Owner Subject check, default-deny for new tools, as Fugue's `OWNER_TOOLS` does. ANT-0008 checks the refusal live; this makes the pattern explicit for ANT-0006's plan.
