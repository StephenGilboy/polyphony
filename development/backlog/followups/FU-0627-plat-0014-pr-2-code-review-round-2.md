---
id: FU-627
picked_up_by: "PLAT-0014 PR 3"
status: "done: PR 3 puts a zero-width space after the escaped `@` (checked with cmark-gfm: `a&#64;b.example` links, `a&#64;&#8203;b.example` doesn't); filed as FU-625, renumbered because OPS-0009 filed another FU-625 the same day"
---

PLAT-0014 PR 2 code review round 2: GitHub's renderer decodes `&#64;` before autolinking, so an email-shaped file name (`a@b.example`, `xmpp:a@b.example/r`) still renders as a link in the review map's summary. Break the address after `@` (for example `&#8203;`) and test against rendered HTML, not the escaped string.
