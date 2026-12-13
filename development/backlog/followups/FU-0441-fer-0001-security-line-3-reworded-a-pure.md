---
id: FU-441
picked_up_by: "FER-0002"
status: "closed: FER-0002 (PR #83) consumes with one guarded `UPDATE ... WHERE used_at IS NULL RETURNING` (`consumeSignInLink`); the table refuses setting a used mark back (`sign_in_links_used_once`); security tests for concurrent and repeated consumes"
---

FER-0001 (security line 3, reworded): a pure rule can't tell a used flag set back from an unused link, so single use is the store's. FER-0002 adds a security line: given a Sign-in link record whose used flag was set back, when it is consumed, then the consume is atomic (one conditional write) and a second consume fails, whatever the flag says.
