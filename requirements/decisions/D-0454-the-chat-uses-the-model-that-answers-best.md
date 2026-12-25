---
group: "2026-12-25 The chat's default model (FU-832)"
---

### D-454 The chat uses the model that answers best, with one other as its backup [DECIDED 2026-12-25 by Stephen (whichever model works best, and one backup); mechanics PROPOSED; amends D-85]
- **The default is the model that answers best in our own checks (amends D-85's "One fast model is the default").** Today that is Qwen 3.8 27B.
- **One to four Workers AI models are selectable (amends D-85's "two to four").** For now it is Qwen alone. A backup joins the list once it has done as well in the same checks (FU-1037).
- **GLM 4.7 Flash is parked, not deleted.** It isn't shown and a turn that names it is refused. A cap for it in config is still accepted and ignored, so nothing in config changes, now or if it comes back.
- The rest of D-85 stands: other providers' models are listed but disabled, a selectable model supports Tool calling and has its own daily cap, and staging asks each selectable model one question that needs a Tool.
*Why:* a visitor mostly keeps the default, so the default should be the one that answers best. A second choice that answers worse isn't a real choice.
*What it costs:* Qwen is slower and costs more a token than GLM. The daily cap still bounds the spend. Until a backup joins, the chat has nothing else to offer when Qwen's cap is used up or Cloudflare has a fault with it; the page then points to connecting your own agent, as it does today when a model runs out.
*Alternatives:* keep GLM as the second choice (the page would still offer the weaker one); add a backup now, unmeasured (it could answer worse than what it replaces).
