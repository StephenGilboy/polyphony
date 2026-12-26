---
group: "2026-12-25 The chat's default model (FU-832)"
---

### D-454 The chat uses the model that answers best, with one other as its backup [DECIDED 2026-12-25 by Stephen (whichever model works best, and one backup); mechanics PROPOSED; amends D-85]
- **The default is the model that answers best in our own checks (amends D-85's "One fast model is the default").** Today that is Qwen 3.8 27B.
- **One to four Workers AI models are selectable (amends D-85's "two to four").** Today they are Qwen and its backup, DeepSeek V4.1 Flash (FU-1037). A backup must have been through the same checks. It has to answer well there, not as well as the default in every check.
- **GLM 4.7 Flash is parked, not deleted.** It isn't shown and a turn that names it is refused. A cap for it in config is still accepted and ignored, so nothing in config changes, now or if it comes back.
- The rest of D-85 stands: other providers' models are listed but disabled, a selectable model supports Tool calling and has its own daily cap, and staging asks each selectable model one question that needs a Tool.
*Why:* a visitor mostly keeps the default, so the default should be the one that answers best. The backup is for the day the default's cap is used up or Cloudflare has a fault with it.
*What it costs:* Qwen is slower and costs more a token than GLM. The daily cap still bounds the spend, and the backup has one of its own, so the most the chat can spend in a day is the two together. Cloudflare allows the account 20 calls a minute to DeepSeek, so it carries a few visitors at a time and not a busy day's traffic. The visitor changes model by hand: when a model runs out or an answer fails, the page says to try another model or connect your own agent.
*Alternatives:* keep GLM as the second choice (the page would still offer the weaker one); add a backup unmeasured (it could answer worse than what it replaces); Gemma 4 26B as the backup (too many of its answers ended in an error); move to the backup without asking (the visitor chose the model, and it would spend a second cap unseen).
