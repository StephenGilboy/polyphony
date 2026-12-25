---
id: FU-972
picked_up_by: "ARP-0003, ARP-0004"
status: "open"
---

Arpeggio's Board Tools aren't built, so every B11 and B12 entry in `development/threat-proofs.toml` is `unproven`. `arpeggio-core` has the rules and their tests; no Worker calls them yet. When ARP-0003 and ARP-0004 land, name the tests that prove: a private Board shows only to its owner and answers anyone else as no Board does, hidden characters are refused in every text field, contact details stop a publish, a public Board never holds notes or its owner, a write needs explicit arguments and no stored text is ever acted on, only the Owner's Subject publishes, and nothing of a Board is cached. Name tests that go through the Worker: a core rule's own test stays green when the Worker never calls it.
