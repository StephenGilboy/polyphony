---
id: FU-758
picked_up_by: "OPS-0008"
status: "open"
release: FUG-0011
---

OVT-0005 (plan, 2026-12-18): the public chat is the first model caller and ships with only its own per-model daily caps; OPS-0008's account-wide spend ceiling isn't built, and the Owner chose budget alerts plus that ceiling over a hard account limit (FU-310). Before a second model caller reaches production, OPS-0008's ceiling must be built and every model caller (the chat, Antiphon's triage, Fugue's moderation) must reserve through it. This follow-up gates Fugue's first production deploy (FUG-0011).
