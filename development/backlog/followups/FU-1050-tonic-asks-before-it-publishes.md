---
id: FU-1050
picked_up_by: "a TON story after FUG-0018"
status: "open"
---

`tonic.publish_profile` and `tonic.rollback_profile` check only the Scope `tonic:write`, as Fugue's publishing Tools did before D-462. They should ask the Owner first in the same way. Until they do, `tonic:write` stays out of the agents' set (D-464).
