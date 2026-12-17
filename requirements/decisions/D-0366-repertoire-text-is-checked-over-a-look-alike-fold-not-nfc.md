---
group: "2026-12-16 Repertoire core (REP-0001)"
---

### D-366 Repertoire text is checked over a look-alike fold, not NFC-normalised [PROPOSED 2026-12-16; amends D-346 item 1; found by REP-0001's plan]
- **The change.** D-346 item 1 says every Lesson field is "NFC-normalised". `repertoire-core` stores text as written and runs both nets over a look-alike fold (lower case, whitespace collapsed, full-width to ASCII, combining marks dropped, precomposed Latin to its base letter, a fixed Cyrillic and Greek look-alike table). Read D-346 item 1 as "checked over a look-alike fold" in place of "NFC-normalised".
- **Why.** The workspace has no Unicode normalisation crate, and NFC alone does not map look-alikes, which is what an injection or a private term would use. Fugue and Antiphon made the same choice; the fold is copied from `fugue-core` (D-31: no core depends on another Motif's core).
- **Limits.** The fold is not a UTS #39 confusable skeleton; scripts outside its table get through, which REP-0006's eval set measures. The Owner's Approval of the exact text stays the boundary (D-346 item 3).
