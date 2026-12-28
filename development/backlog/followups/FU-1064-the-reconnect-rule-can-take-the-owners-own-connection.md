---
id: FU-1064
release: FER-0026
picked_up_by: "FER-0026 PR 1 (done: both places go by the app's name and leave the Owner's own connections alone, which don't change)"
status: "done"
---

From REP-0004's last code review (Round 1, PR 6). When the agents' Scopes change, the Owner is told to revoke every connection whose Scopes include `repertoire:propose` but not `repertoire:curate`. That can take the Owner's own Claude Code connection, which they want to keep because it publishes on the blog. The rule stands in two places: "When the agents' Scopes change" in `development/runbooks/owner-sign-in.md`, and the comment on `OWNER_AGENT_SCOPES` in `crates/counterpoint/src/policy/table.rs`.

REP-0004's Owner step names the connection to keep by its `fugue:write`. That stops working with FER-0026, which gives that Scope to the agents' set. So:
- Give both places a rule that names what to revoke, the agents' older connections, and says to leave the Owner's own.
- Find another way than `fugue:write` to tell the two apart on the Grants page, and use it in FER-0026's Owner step. Its plan has Claude Code pin the agents' set, so settle first whether the Owner's own Claude Code connection is to change at all.
