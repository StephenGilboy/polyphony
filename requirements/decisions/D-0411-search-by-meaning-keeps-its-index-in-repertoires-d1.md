---
group: "2026-12-23 A Library that builds on itself"
---

### D-411 Search by meaning keeps its index in Repertoire's own D1 [DECIDED 2026-12-23 by Stephen (add search by meaning); mechanics PROPOSED; written by REP-0016; amends D-343's "no embeddings", applies D-352, D-387]
- **What.** `repertoire.search` also finds the published Lessons closest in meaning to the caller's words, using an embedding model on Workers AI. Lessons that hold every word still come first.
- **Where.** One row per **public** Lesson in Repertoire's D1, written only while the Lesson is published and public, and deleted in the same transaction as its Withdrawal or narrowing. `repertoire-core` does the comparing. Lessons for the Owner, a Group or one person are found by their words, and are never sent to a model; indexing them too is a later choice (FU-920).
- **What is sent to Cloudflare.** The words of each search, a Visitor's or the Owner's, and the text of public Lessons. Workers AI says it keeps and trains on none of it.
- **What leaves.** Never a vector or a score: a vector gives away much of its Lesson's text, and a score could hint at what a caller can't see. Backups leave the table out, because it can be made again.
- **When the model can't be used** (down, slow, or out of budget), or a public Lesson isn't indexed yet, the word search answers, so no search finds less than it did before. Publishing never waits for it.
*Why:* in a test over 73 lessons and 20 questions, today's search found a right Lesson for none of the questions as typed, the closest by words (FU-894's rule on that day) found 12, and meaning found 19 or 20 depending on the model.
*Alternatives:* Vectorize (its deletes finish later and outside D1's transaction, so a withdrawn Lesson could linger; look again if the Library outgrows a full comparison); AI Search (reads D1 on a schedule of minutes, so the same gap); a score cutoff (right and wrong answers' scores overlap, so the reader judges instead).
