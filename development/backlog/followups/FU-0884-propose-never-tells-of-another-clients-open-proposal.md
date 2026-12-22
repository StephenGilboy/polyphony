---
id: FU-884
picked_up_by: "REP-0004"
status: open
---

Agents' Proposals (REP-0004) will share the `proposals` table with the Owner's imports. `repertoire.import` answers with the reference of a Proposal that is already open, whichever client made it (FU-881), which is fine for the Owner. `repertoire.propose` must not: an agent could learn that another client's text is open by sending the same text. Look up repeats only among the calling client's own Proposals there, and test that another client's identical text gets the answer a new one gets.
