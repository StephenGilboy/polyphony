---
id: FU-1051
picked_up_by: "OVT-0015, or whichever story first lets an agent's Proposal be approved"
status: "open"
---

Withdrawing a published Lesson replaces its Record with a tombstone, but the approved Proposal it came from keeps the whole text in `proposals`, as do turned-down ones. No Tool shows it, and it is in the nightly copy. REP-0004 deletes the text of a Proposal turned down as `not_shareable`, and nothing else.

Recommendation: `repertoire.withdraw` empties the approved Proposal's text in the same batch, when the reason is that the Lesson shouldn't have been shared, and deletes any approval request that names it. `curation_log` already links the two. It must land before an agent's Proposal can be approved, since agents add text the Owner didn't write.
