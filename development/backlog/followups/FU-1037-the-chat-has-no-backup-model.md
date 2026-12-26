---
id: FU-1037
picked_up_by: "Its own fix PR, after a live run of the chat's evals on the candidates"
status: "done: DeepSeek V4.1 Flash is the backup (D-454)"
---

FU-832 (2026-12-25): the public chat offers one model, Qwen 3.8 27B, and the Owner wants one other as its backup (D-454). Candidates from Cloudflare's catalogue, read 2026-12-25: Gemma 4 26B (`@cf/google/gemma-4-26b-a4b-it`) and DeepSeek V4.1 Flash (`@cf/deepseek-ai/deepseek-v4.1-flash-1214`). Before one can be called: confirm that its tokenizer keeps the cap's input bound and that `max_completion_tokens` bounds its output with thinking off, as `models.ts` records for each model, and run the chat's evals on it live, which needs the Owner's yes. The deployed CHAT needs a cap for the new model before the change that lists it merges. Done when a backup is listed and answers staging's Tool question, or when the Owner decides the chat stays with one model.

From #670's review: the page's message after a fault says only to try again, while D-454 says it points to connecting your own agent; make the two agree. D-454 asks a backup to do as well as the default in the same checks. The Owner asked for the best model and a backup, so a good second best is enough; say so there.

Done (2026-12-25): the Owner ran the chat's evals on both. DeepSeek V4.1 Flash joins the list; too many of Gemma 4's answers ended in an error. The two wordings from #670's review are settled in the same change.
