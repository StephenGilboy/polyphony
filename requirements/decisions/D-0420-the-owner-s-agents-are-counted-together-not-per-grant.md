---
group: "2026-12-23 How agents hold access (REP-0008)"
---

### D-420 The Owner's agents are counted together, not per Grant [PROPOSED 2026-12-23; amends D-345's mechanics]
- **One connection, new every week.** The Owner's agents share one Agent Grant, which ends after seven days (D-358). What D-345 keeps per Grant would start again at each sign-in.
- **The daily cap** counts the Proposals made with `repertoire.propose` over all the Owner's Grants.
- **`repertoire.my_proposals`** lists the Proposals made with `repertoire.propose` through any of the Owner's Grants: reference, day, Source label, state and decline reason, never proposed text, since the list now crosses projects.
- **Imports are outside both.** `repertoire.import` stores Proposals in the same table, but a bulk load neither uses up the agents' day nor shows in their list.
- Unchanged: an Agent Grant never holds `repertoire:curate`, and a Sketch names the client that wrote it (D-346, D-348).
*Why:* per Grant, agents lose sight of last week's Proposals, and a new sign-in resets a cap that is there to bound a stolen Grant.
*Accepted cost:* one bad session can use up the day for every project. The server can't tell projects apart behind one Grant, and a share per project would rest on a label the session picks.
*Alternatives:* a connection per project (a weekly sign-in for each); a share of the cap per Source label (the session chooses the label).
