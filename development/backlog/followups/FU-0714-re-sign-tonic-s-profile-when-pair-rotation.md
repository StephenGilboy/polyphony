---
id: FU-714
picked_up_by: "FU-270 (pair rotation)"
status: "open"
---

TON-0007 plan review (Dec 13): when the deploy gains pair rotation (FU-270), rotating `tonic-profile` keeps the old public key in `PUBLISH_VERIFYING_KEYS` for one rotation; the Owner then calls `tonic.publish_profile` on the current version, which re-signs its metadata and the pointer with the new key. Versions signed only by a dropped key are refused as rollback or publish targets ("signed by a retired key"), marked in `tonic.profile_versions`, and removed by pruning or `tonic.withdraw_version`. Build that step and its tests with the rotation (D-351).

TON-0007 PR 4: also bring `development/runbooks/incidents/compromised-claim-or-publish-key.md` up to date for Tonic. Tonic's publish key is now its own generated secret (`TONIC_SIGNING_KEY`), not a content source's, and rotating it is this step, not TON-0003's command. Until then a suspected leak has the gap every generated pair has (D-351).
