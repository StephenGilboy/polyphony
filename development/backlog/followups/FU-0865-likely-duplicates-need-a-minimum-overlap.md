---
id: FU-865
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

REP-0007's HUMAN check on staging (2026-12-22): `repertoire.import` listed all three seed Lessons as likely duplicates of a text about something else. The search joins the title's words and the Themes with `OR` and takes the best three with no minimum, so one shared word ("run", "write") is enough, and a bigger library makes it worse, not better. Compare the words of both texts in the core: call a found Lesson a likely duplicate only when enough is shared, and list the rest as closest Lessons, so nothing is hidden.
