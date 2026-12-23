---
id: FU-958
picked_up_by: "The next Repertoire story that changes the text rules in `crates/repertoire-core`"
status: open
---

A Lesson's title may consist only of characters that look blank, such as U+2800 (the empty braille pattern), or of stacked accents. Import takes it, and the Owner sees an empty title in the Approval form and, once published, in the lists. It stays on its own line and hides none of our words, so it misleads nobody about the Audience or the security flag. Found in the review of FU-895; older than it.

Recommendation: refuse a title with no letter or digit, at import and at propose. Limiting stacked accents is harder to do without refusing real languages, so decide that apart.
