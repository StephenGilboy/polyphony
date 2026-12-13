---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-315 The lane's lock is a label on its own issue, not a tag [DECIDED 2026-12-10 by Stephen (card in the merge-lane thread: switch the lock to the issue label); written by FU-604; amends D-314's lock and its Alternatives line]
- The lock is the label `merge-lane-locked` on the issue titled `merge-lane lock` that the lane's own GitHub login opened: the oldest such issue, open or closed, made on the first run and reopened if closed (a lane that cannot reopen it stops). An issue or comment by any other account counts for nothing.
- A lane adds the label, comments a claim with a random run id, then reads the issue's timeline. The owner is the first claim by the lane's login after the label went on. The lane checks the same before every merge (and that the issue is open), and removes the label at the end only while the lock is still its own. The stale age, `--break-stale-lock`, the twenty-minute stop and exit 3 are as in D-314.
- **Accepted risk:** this is not strictly atomic. Two lanes claiming at the same moment could both start; the per-merge ownership check stops the loser after at most one merge, and every merge stays pinned to its head.
*Why changed:* Claude cloud sessions, where the steward runs the lane, cannot write git tags or refs: the GitHub proxy answers 403. Issues, labels and comments work there. D-314's Alternatives line rejecting a lock in an issue or a comment as "not atomic" is superseded: the claim order gives one owner, with the risk above.
*Alternatives:* the tag lock of D-314 (cannot be written from where the lane runs); the latest `labeled` event wins (lanes on one account can't be told apart by the event); a lock in the issue's body or title (edits are not conditional).
