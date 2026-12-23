---
group: "2026-12-23 A Library that builds on itself"
---

### D-411 Search by meaning keeps its index in Repertoire's own D1 [DECIDED 2026-12-23 by Stephen (add search by meaning); mechanics PROPOSED; written by REP-0016; amends D-343's "no embeddings", applies D-352, D-387]
- **What.** `repertoire.search` also finds the published Lessons closest in meaning to the caller's words, using an embedding model on Workers AI. Lessons that hold every word still come first.
- **Where.** One row per published Lesson in Repertoire's D1, written only for a Lesson that is still published and deleted in the same transaction as its Withdrawal. The caller's Audience filters rows in SQL before anything is compared, and `repertoire-core` does the comparing.
- **What leaves.** Never a vector or a score: a vector gives away much of its Lesson's text, and a score could hint at what a caller can't see. Backups leave the table out, because it can be made again.
- **When the model can't be used** (down, slow, or out of budget), the word search answers. Publishing never waits for it.
*Why:* in a test over 73 lessons and 20 questions, today's search found a right Lesson for none of the questions as typed, matching any word found 14, and meaning found 19 or 20 depending on the model.
*Alternatives:* Vectorize (its deletes finish later and outside D1's transaction, so a withdrawn Lesson could linger; look again if the Library outgrows a full comparison); AI Search (reads D1 on a schedule of minutes, so the same gap); a score cutoff (right and wrong answers' scores overlap, so the reader judges instead).
