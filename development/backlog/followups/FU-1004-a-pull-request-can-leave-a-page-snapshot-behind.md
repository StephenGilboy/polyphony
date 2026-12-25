---
id: FU-1004
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

Pull requests don't run the accessibility check (D-354, D-378), so one that changes a page's words can leave the page's committed accessibility snapshot behind, and only the nightly says so. #605 did that to the privacy notice (FU-997). An ordinary Overture test now holds the words of the snapshots of `/privacy` and `/terms` to the pages, with no browser.
