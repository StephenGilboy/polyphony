---
group: "2026-12-07 Antiphon"
---

### D-98 Categories and Tags are the Owner's configuration, kept out of the repo [PROPOSED 2026-12-07; default until OQ-19 is answered; applies D-06]
The Category set and the Tag vocabulary (each Category with a default Priority suggestion the model is shown) are a document the Owner sets through `antiphon.vocabulary_set` (Private, `antiphon:write`), validated by `antiphon-core` and stored in Antiphon's D1. The public Category list (what a visitor may pick from) is part of what `antiphon.intake` returns. The repo holds only a synthetic example vocabulary for tests and staging.
Nothing in the Vocabulary can lift a Priority above its cap (D-93). Routing rules beyond that ("anything about X is at least High for Recognised senders") wait for a need (FU-097).
*Why:* what Stephen wants to hear about, and how urgently, is his to change without a deploy, and some of it is nobody else's business.
