---
id: FU-494
picked_up_by: "FER-0010 PR 2 (done: a link's request goes with it by trigger, tested in retention_run.test.ts; it never outlives its link, so it needs no row of its own)"
status: "done"
---

FER-0003 PR 2: `sign_in_link_requests` holds the authorize query and the browser's keyed cookie hash. FER-0010's retention deletes it with its link (the trigger already cascades); add it to the retention table and its test.
