---
id: FU-022
picked_up_by: "CTR-0005 (split function), FER-0004 (calls it)"
status: "closed: CTR-0005 adds `split_scope_request` (`offline_access` a flag, a closed list; an empty request defaults to the Public scope set, D-195); `parse_oauth_string(\"\")` stays the empty set; FER-0004 calls it"
---

Clients may add `offline_access` to the scope string. Under D-24, CTR-0005 adds the Counterpoint function that splits OAuth-level tokens out and Fermata only calls it; `parse_oauth_string("")` is the empty set.
