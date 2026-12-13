---
id: FU-461
picked_up_by: "INFRA-0007 (Stephen chose a story of its own, 2026-12-09; before FER-0003's live replay, FU-463)"
status: "done (INFRA-0007, D-280: the store, reader and live scenarios; its Email Routing rule lands with the chain's infra PR)"
---

OPS-0003 (D-46): staging's mail capture store does not exist: an Email Routing literal rule for one allowlisted staging address (subdomains take literal rules only), a staging-only Worker whose `email()` handler stores the message, and storage readable only through Access by CI. A new trust boundary; needs an owner before any sign-in can be replayed live.
