---
id: FU-354
picked_up_by: "FUG-0011 (FU-360)"
status: "done (FUG-0011 PR 2: both are rows in `secrets.json`, made once by the deploy)"
---

FUG-0002 (FU-218): provision two Worker secrets for `createKeys`, one for the duplicate-key key and one for the Feed cursor keys (each 32 random bytes, base64url); `createKeys` refuses equal bytes.
