---
id: FU-354
picked_up_by: "FUG-0011 (FU-360)"
status: "open: FUG-0003 reads `FUGUE_DUPLICATE_KEY_SECRET` and `FUGUE_CURSOR_KEYS`; provisioning them is FU-360"
---

FUG-0002 (FU-218): provision two Worker secrets for `createKeys`, one for the duplicate-key key and one for the Feed cursor keys (each 32 random bytes, base64url); `createKeys` refuses equal bytes.
