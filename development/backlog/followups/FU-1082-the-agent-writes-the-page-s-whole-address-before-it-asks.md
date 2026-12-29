---
id: FU-1082
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

Stephen tried FU-1076 on staging (2026-12-28). The question named the right Page, and Decline changed nothing. But before the question the agent wrote only "You can check it at the staging link", with no address, and gave the link after the answer. `fugue.unpublish_page` and `fugue.publish_page` told it to "give" the Page's `url` to the Owner. They say now to write a message with the whole `url` in it first.
