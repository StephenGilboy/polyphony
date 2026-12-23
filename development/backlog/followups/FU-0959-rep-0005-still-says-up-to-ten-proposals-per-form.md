---
id: FU-959
picked_up_by: "The next backlog-only PR that touches REP-0005"
status: open
---

REP-0005's acceptance line still says "Given up to ten Proposal references" and that a set too large for a form "is refused with a request to approve fewer". Since FU-895 a form holds one Proposal, and one that is too long for it is refused with "That text doesn't fit in a form. Nothing was written." D-345 allows at most ten, so it needs no change. Reword the line, or point it to FU-895.
