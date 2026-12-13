---
id: FU-218
picked_up_by: "FUG-0002, FUG-0005"
status: "open: FUG-0002's part done (`createKeys` takes the two keys as separate arguments and refuses equal bytes with `SameKeyBytes`; provisioning the two secrets is FU-354)"
---

FUG-0013: provision the duplicate-key key (`DuplicateKeyKey`) and the Feed cursor key (`FeedCursorKey`) from two separate secrets; the core's types and length-prefixed labels keep them apart in code, but only the shell can keep the bytes apart (NIST SP 800-224 R6).
