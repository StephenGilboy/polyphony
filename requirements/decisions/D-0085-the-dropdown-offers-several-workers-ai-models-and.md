---
group: "2026-12-06 Overture"
---

### D-85 The dropdown offers several Workers AI models and shows others it can't call [DECIDED 2026-12-06 by Stephen; mechanics PROPOSED; answers OQ-02, refines D-12]
*Stephen's choice:* two to four Workers AI models are selectable; models from other providers are listed but disabled with "connect your own agent to use this model".
- The list (model id, label, whether callable) is a domain constant in Overture, reviewed like code; a selectable model must support Tool calling. One fast model is the default. Each callable model has its own daily cap in config (D-29).
- Disabled entries link to `/connect`. No call ever goes to a third-party provider; there is no AI Gateway route to one and no key for one.
- Staging's live checks (OPS-0003) ask each selectable model one question that needs a Tool, so a model Cloudflare retires or breaks fails staging rather than production.
*Why:* real choice at Workers AI cost, the counter cap (D-29) stays enough, and the disabled entries point people at the agent-first path.
