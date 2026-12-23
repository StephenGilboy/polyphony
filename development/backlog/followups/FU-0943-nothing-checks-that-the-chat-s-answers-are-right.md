---
id: FU-943
picked_up_by: "OVT-0014, or its own small PR"
status: "open"
---

Nothing checks that what the public chat says about the Owner is true. Staging's Tool question (`development/live/overture/chat.mjs`) checks that a Tool ran and an answer came, never the words; since FU-828 no answer is shown without a lookup, but a model can still misread what it looked up. The check also takes the chat's fixed "I couldn't look that up" as a good answer.

Smallest check: in the same live run, read one public fact from Tonic (a current project's name, say) and require the answer to staging's existing question to contain it, once per callable model. It asks no extra question of any model. OVT-0014's evals go further, with fair questions about a made-up Owner. Done when a wrong or empty answer about the Owner fails a check.
