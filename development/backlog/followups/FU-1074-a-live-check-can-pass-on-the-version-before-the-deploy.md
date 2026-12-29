---
id: FU-1074
picked_up_by: "Open"
status: open
---

A live check that runs right after a deploy can pass on the version before it (FU-1073). When another check fails for the same reason, every check that can run twice does, and the run names the rest. When none fails, nothing shows that the old version answered, so a page the new version broke can pass on production until someone looks. No answer says which version gave it. One way to close this is Cloudflare's version metadata binding: each public Worker names its version's tag in a header, and the checks wait until they see the commit just deployed.
