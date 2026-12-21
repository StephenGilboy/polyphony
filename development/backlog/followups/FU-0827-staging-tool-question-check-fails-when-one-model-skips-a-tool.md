---
id: FU-827
picked_up_by: "Its own fix PR"
status: "done"
---

OVT-0007 (2026-12-20): once FU-825 let the staging chat checks reach Workers AI, `main`'s deploy run 50675919838 (b355f3a) still failed `staging-live` on `overture.chat-tool-question`: qwen-27b answered with a Tool event, text and done; glm-flash answered without calling a Tool ("no tool event"); nemotron-super ended in an SSE error event, and the check didn't say which. Whether a model calls a Tool is the model's choice, so asking it of every model on every deploy makes every deploy a coin toss, while the Tool path needs proving only once a run.

Fixed in its own PR: each model must answer 200 as an event stream with text, end with done and send no error event, and the detail names each error event's code (`errorCodes`); at least one model in the run must call a Tool, and the detail shows each model's Tool count. The fake staging can now skip the Tool for one model (must pass) and end a model's turn in an error event (must fail naming its code). glm-flash's skipped lookup is FU-828.
