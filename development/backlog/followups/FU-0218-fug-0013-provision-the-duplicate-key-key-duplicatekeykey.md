---
id: FU-218
picked_up_by: "FUG-0002, FUG-0005"
status: "done (FUG-0002: `createKeys` refuses equal bytes; FUG-0011 PR 2: the deploy makes the two secrets apart)"
---

FUG-0013: provision the duplicate-key key (`DuplicateKeyKey`) and the Feed cursor key (`FeedCursorKey`) from two separate secrets; the core's types and length-prefixed labels keep them apart in code, but only the shell can keep the bytes apart (NIST SP 800-224 R6).
