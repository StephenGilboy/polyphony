---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-314 One lane at a time [PROPOSED 2026-12-10; written by PLAT-0012]
- The lane holds the annotated tag `merge-lane-lock` while it runs, made with a single create that GitHub refuses if the tag exists. A second lane stops at once. The lane removes the lock when it ends, only while it still points at its own tag, and checks the same before every merge: a lane that lost its lock stops. It starts no merge after twenty minutes, so a live lane never looks stale.
- A lock older than half an hour (by its tag's date, or the time in its message) can be taken with `--break-stale-lock`. **Accepted risk:** two lanes breaking the same stale lock at the same moment could both start; the per-merge check stops the one that lost, after at most one merge, and every merge is still pinned to its head.
*Why:* two lanes at once would bring back the bursts and could merge a stacked PR out of order.
*Alternatives:* a lock in an issue or a comment (not atomic); a lock on one machine (lanes run in different cloud sessions).
