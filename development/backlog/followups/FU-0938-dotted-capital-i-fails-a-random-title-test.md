---
id: FU-938
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

`every_term_is_a_quoted_string_of_letters_digits_or_a_theme` (`crates/repertoire-core/tests/curation.rs`) tries random titles and fails when one holds `İ` (U+0130) in a word long enough to search, so any PR's checks, or `main`'s, can go red by chance. `duplicate_words` split the title into words before lower-casing them, and `İ` lower-cases to `i` and U+0307, a combining dot that is neither a letter nor a digit.
