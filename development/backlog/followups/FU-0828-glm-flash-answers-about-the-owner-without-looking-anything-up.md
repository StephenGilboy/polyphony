---
id: FU-828
picked_up_by: "An Overture chat-quality story"
status: "done: no answer is shown until a Tool has answered (FU-831's PR)"
---

FU-827 (2026-12-20): on real staging (deploy run 50675919838), asked "What is the site owner working on these days? Please check before answering.", glm-flash (GLM 4.7 Flash) answered with text and no Tool call, so whatever it said about the Owner came from the model, not from the site's Motifs. qwen-27b called a Tool for the same question. The answer text is logged nowhere, so ask glm-flash the same question on staging and read it, then decide: a firmer system prompt line ("answer about the Owner only from a Tool result; say you don't know otherwise"), `tool_choice` for the first call where the question names the Owner, or taking glm-flash off the callable list if it keeps skipping. Done when a staging run shows each callable model calling a Tool for that question, or the chat refuses to answer about the Owner without one.

Done by the second half of its done line: a turn shows a model's own text only once a Tool has answered in that turn. A model that answers without looking is asked once more with a Tool call required, and if it still doesn't look, the visitor reads a fixed sentence saying the chat couldn't look that up. The system prompt says the same in words. Staging's Tool question, asked after every deploy and nightly, shows how each real model takes it.
