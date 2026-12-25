---
id: FU-760
picked_up_by: "the next PLAT story that touches development/scripts/lib/merge_rules.py"
status: "done: this PR"
---

`merge_rules.parse_verdict` treats any line starting `Round <n>` as a verdict line (`VERDICT_LINE`), so a prose summary such as "Round 1's five findings are answered ... APPROVE or ESCALATE" holds two verdict words and is read as ambiguous. The line was reworded on the branch (c43877c), but the older commits of ANT-0002's chain still hold it (the plan-APPROVE commit 4cced64 included), so `review-and-merge.sh` sees no plan verdict there, reads the build commits as coming before the APPROVE, and refuses #305, #311 and #313 (Dec 18), although the final plan and notes are fine; the Owner merged them by hand. Fix: count only verdict-shaped lines (a heading, `#+ Round <n>( \(PR ...\))?: WORD`), or ignore an ambiguous line in prose, with a unit test for a prose line starting "Round". Until then, reviewers should not start a summary line with "Round".
