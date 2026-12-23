---
id: FU-944
picked_up_by: "fix(FU-944)"
status: "done: this PR"
---

Storage faults during refresh answer try again. When a store Fermata needs to refresh a sign-in fails, the client gets 503 `temporarily_unavailable` and no new tokens, keeps its refresh token, and can repeat the request once the store works. FU-880 did the same for the token check.
