---
id: FU-974
picked_up_by: "FUG-0006, FUG-0007"
status: "open"
---

Fugue's moderation and the Owner's response list aren't built, so B15 in `development/threat-proofs.toml` has `unproven` entries for them. `fugue-core` has the moderation rules and their tests; no Worker calls them yet. When FUG-0006 and FUG-0007 land, name the tests that prove: the two moderation models are called with no Tool, an answer off its schema is held, what the safety model names for dropping is dropped, a muted sender is dropped with no model call, a flood is held with one alert, and the Owner's list shows summaries and no reader's text. Name tests that go through the Worker: a core rule's own test stays green when the Worker never calls it.
