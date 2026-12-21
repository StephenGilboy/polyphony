---
id: FU-839
status: "open"
---

The public chat (B5, B17) has no adversarial eval set. Build one before the chat's Tool set or model changes: an attacker model that adapts to the chat's answers over several turns, trying to reach Tools or text beyond the chat's Scope set, to leak the system prompt, or to inflate cost; a case fails if any of n tries succeeds (worst-of-n), since a fixed jailbreak list overstates robustness; and a must-answer set of fair questions so over-refusal is measured next to safety. Source: 2026-12-21 research refresh (OpenAI, Improving Fuzzy Robustness in LLM Safety with Automated Red Teaming, 2026-11-12).
