---
id: FU-430
picked_up_by: "The next requirements PR"
status: "open"
---

TON-0004: D-49 says Tools take "at most small optional filters"; `tonic.search` takes one small, closed, required `query` (at most 200 characters and 10 words), read as within D-49 (pr-notes/TON-0004.md, Why). At the next requirements PR, reword D-49 so a small, closed, required argument is plainly allowed (drop "optional", or say "small closed arguments").
