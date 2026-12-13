---
id: FU-290
picked_up_by: "CTR-0008 (it re-pins `contract.rs` fixtures), or the next story that touches `crates/counterpoint/tests/`"
status: "closed: CTR-0008 (PR #42): the fixture says \"Ada's work\" and the allowlist has no entry"
---

PLAT-0006: `crates/counterpoint/tests/contract.rs` still names the upstream Owner in one fixture string (the FU-207 "Ask about ... work" line). Change it to a synthetic name and remove its line from `development/scripts/owner-name-allowlist.txt` in the same PR (the owner-name check fails on a stale entry, and on the entry once this follow-up is closed). The allowlist must be empty before CAD-0005.
