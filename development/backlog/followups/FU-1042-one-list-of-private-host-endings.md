---
id: FU-1042
picked_up_by: "The next Repertoire story that touches `site_rules.rs`, after KIT-0001's PR 2"
status: "open"
---

KIT-0001: Counterpoint and `repertoire-core` (`site_rules.rs`, `PRIVATE_ENDINGS`) each hold a list of host endings that are local or private. Counterpoint's leaves out `example`, on purpose. `repertoire-core` depends on Counterpoint, so it can use that list and add `example`; until then, an ending added to one is added to the other by hand.
