---
id: FU-669
picked_up_by: "`fix(FU-669)`"
status: "done: `fix(FU-669)` makes the owner the first claim by the lane's login made in or after the label's second (wherever GitHub lists it), the previous holder's excepted, walks the timeline's cycles without recursion, reads the lock once more when its own claim is missing, and waits a second after breaking a stale lock"
---

PLAT-0012 trial (Dec 13): the lane lost its own lock twice. When the label and the claim comment land in the same second, GitHub can list the claim before the `labeled` event, so `lock_state` (FU-604) found no claim after the label, the run judged it had lost, exited 3 and left its own label on: a lock held by nobody until it went stale (30 min).
