---
id: FU-973
picked_up_by: "ANT-0004"
status: "open"
---

Antiphon's Triage isn't built, so B13 in `development/threat-proofs.toml` has `unproven` entries for it. `antiphon-core` has the rules and their tests; no Worker calls them yet. When ANT-0004 lands, name the tests that prove: the model is called with no Tool, a new sender can't make a Message urgent, and nothing of a hostile model answer is kept. Name tests that go through the Worker: a core rule's own test stays green when the Worker never calls it.
