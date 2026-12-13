---
group: "2026-12-07 Fugue moderation and the Feed"
---

### D-131 Harassment the safety model can't name is dropped through the sorter [DECIDED 2026-12-07 by Stephen; amends D-114]
- Workers AI's safety classifier (`@cf/meta/llama-guard-3-8b`) has no category for general harassment: threats and intimidation sit in S2, sexual harassment in S3, hate in S10 (model card and Cloudflare's guardrails page, read 2026-12-07). So D-114's "harassment" can't come from the safety model alone.
- The sorter's closed output schema gains an optional `harassment` flag. A flagged Response is never Collected. With `moderation.sorter_harassment_drops` (required config) true, it is Dropped; false, Held. Upstream's sample config sets it true.
- The drop set always includes S1, S2, S3 and S10 (`check_config` refuses one without them); other categories are config. Upstream's sample adds S4. S11 (self-harm) is never in the drop set (`check_config` refuses it), and a Response the safety model flags S11 is Held whatever the sorter says (spam or harassment), so a person in distress reaches a human; a muted sender is still dropped without a model call.
- D-114's evaluation set gains harsh-but-civil criticism aimed at the Owner's work as must-keep cases for the harassment flag; a release that drops any of them fails, as before.
*Why:* Stephen wants harassment dropped on the floor like hate. The must-keep cases are what stop "harassment" from eating blunt critics.
*Alternatives:* hold it for Stephen to see (he chose drop); a custom Llama Guard category (unproven on Workers AI; FUG-0006 may still test it).
