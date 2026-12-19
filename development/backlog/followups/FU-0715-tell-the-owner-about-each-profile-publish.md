---
id: FU-715
picked_up_by: "a later Tonic or OPS story"
status: "open"
---

TON-0007 plan review (Dec 13), attacker scenario 5: a prompt injected into the Owner's agent could get a publish approved by an Owner who doesn't read the diff. An Owner notice on each `tonic.publish_profile` and `tonic.rollback_profile` (through the Owner alert path, D-331) would make such a publish visible. Tonic has no mail binding today (D-351).

FUG-0004 (D-376): the same applies to Fugue's `fugue.publish_post`, `fugue.unpublish_post` and `fugue.withdraw_version`; one Owner notice path should serve both Motifs.
