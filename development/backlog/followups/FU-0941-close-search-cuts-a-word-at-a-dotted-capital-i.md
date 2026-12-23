---
id: FU-941
picked_up_by: "The next fix or story that changes repertoire.search, after FU-894 (#529) merges"
status: "open"
---

`close_words` (`crates/repertoire-core/src/reading.rs`, added by FU-894 in #529) lower-cases the search before splitting it into words. `İ` lower-cases to `i` and U+0307, a combining dot, so `İstanbul` is split there and looked for as `stanbul`, which finds nothing. The exact search, which runs first, still finds it. Take the words from `uncommon_words` (FU-938), which splits first and then drops the dot, and add `İstanbul` as a fixed test. Found in FU-938.
