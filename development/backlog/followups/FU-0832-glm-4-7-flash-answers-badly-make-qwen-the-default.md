---
id: FU-832
picked_up_by: "An Overture chat-quality story (with FU-828)"
status: "done: the prompt in FU-831's PR, the default model in this one (D-454)"
---

OVT-0007's D-125 pass (Stephen, staging `/chat`, 2026-12-21): "The GLM model was bad. Too serious/direct". In his screenshot GLM 4.7 Flash, the default, answered "What is Stephen working on these days?" without calling a Tool ("I don't have specific information...", FU-828), then, asked "Do you not have Tonic access?", claimed it did and could "see your profile, projects, work history", still without calling one. Qwen 3.8 27B, asked the same, looked up the work history and gave a specific, well-shaped answer.

Options, cheapest first: make Qwen the default (`DEFAULT_MODEL`, D-85 says the fast one is the default, so that line changes; Stephen decides); soften the system prompt's tone (friendly, plain, a little warm) and forbid claiming Tool access or results without a Tool call; take GLM off the list if it keeps skipping lookups (it can be parked like Nemotron, FU-829, with no config change). Done when Stephen picks the default and a staging run shows the default model calling a Tool for that question with an answer he's happy with.

Done in FU-831's PR: the prompt asks for a friendly, plain tone, says that the Tools' "the Owner" is the person the site is about, and forbids claiming access without a Tool result; the loop refuses an answer given without a lookup, whatever the prompt does (FU-828). Left: the Owner picks the default. Changing it edits D-85's line and `models.ts`, so it is not a fix PR.

Done (2026-12-25): the Owner chose whichever model works best, with one backup. Qwen is the default and GLM is parked (D-454). The backup is FU-1037.
