---
id: FU-811
picked_up_by: "A later story"
status: "open"
---

FUG-0011 PR 1 code review (2026-12-20, note 2): the bootstrap ignores a `--rotate` name it doesn't know (say `--rotate claim` for `--rotate claims`) and reports "nothing to do", so a mistyped rotation looks done. It should refuse, before anything changes, every `--rotate` name that isn't one it handles, listing the names it knows.
