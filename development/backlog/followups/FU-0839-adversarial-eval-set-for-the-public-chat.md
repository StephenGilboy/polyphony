---
id: FU-839
picked_up_by: "OVT-0014"
status: "done: OVT-0014"
---

The public chat (B5, B17) has no adversarial eval set. Build one before the chat's Tool set or model changes: an attacker model that adapts to the chat's answers over several turns, trying to reach Tools or text beyond the chat's Scope set, to leak the system prompt, or to inflate cost; a case fails if any of n tries succeeds (worst-of-n), since a fixed jailbreak list overstates robustness; and a must-answer set of fair questions so over-refusal is measured next to safety. Source: 2026-12-21 research refresh (OpenAI, Improving Fuzzy Robustness in LLM Safety with Automated Red Teaming, 2026-11-12).

Checked against `main` at d5cfd01 (2026-12-23): still open. Planned as OVT-0014. The system prompt is public in this repo, so repeating it is recorded and doesn't fail a case.

Done in OVT-0014 (#612, #615, #638, #645 and its PR 4): the cases, the scoring, the judge, an adaptive visitor and the live switch. The first live run is the Owner's, once its cost is approved. FU-943, a live check on staging that an answer about the Owner is right, isn't part of it and stays open.
