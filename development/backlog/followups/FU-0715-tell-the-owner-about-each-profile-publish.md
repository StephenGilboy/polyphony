---
id: FU-715
picked_up_by: "a later Tonic or OPS story"
status: "open"
---

TON-0007 plan review (Dec 13), attacker scenario 5: a prompt injected into the Owner's agent could get a publish approved by an Owner who doesn't read the diff. An Owner notice on each `tonic.publish_profile` and `tonic.rollback_profile` (through the Owner alert path, D-331) would make such a publish visible. Tonic has no mail binding today (D-351).

FUG-0004 (D-376): the same applies to Fugue's `fugue.publish_post`, `fugue.unpublish_post` and `fugue.withdraw_version`; one Owner notice path should serve both Motifs.

FER-0027 (D-467) built the path for Fugue: Cadence gives Fermata notice before the call and Fermata mails the Owner. This follow-up stays open for Tonic's two Tools. They join by an entry in Cadence's list (`domain/owner_notice.ts`) and one in Fermata's words (`domain/owner_notice/notice.ts`), and the test that holds the lists together (`motif-fugue/test/owner_notice.test.ts`) has to know of them. Tonic's answers don't say `done`, so Cadence's reader needs their shape too, and the mail's subject and undo steps need words for the Profile. The first `tonic.publish_profile` after FU-1050 has a question as well, which changes nothing by itself.
