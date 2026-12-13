---
id: FU-222
picked_up_by: "FUG-0005, FUG-0012"
status: "open"
---

FUG-0005 and FUG-0012 normalise `\r\n` to `\n` in a Response before `check_response`, since `\r` is refused.
