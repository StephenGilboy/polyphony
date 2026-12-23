---
id: FU-937
picked_up_by: "Its own fix PR"
status: open
---

When no Lesson has every word, `repertoire.search` finds Lessons with two of the search's telling words (FU-894). "his", "him", "her" and "she" count as telling words, and questions about the Owner often hold one, so it can pair with a single real word: "What's his phone number?" found an unrelated Lesson when the reviewer asked it over the 64 Lessons drafted for production.

The fix: add them to `QUESTION_WORDS` in `crates/repertoire-core/src/reading.rs`, not to `COMMON_WORDS`, which likely duplicates share. Done when a core test shows that such a question has only its other words left.
