---
group: "2026-12-06 Arpeggio"
---

### D-75 Every public answer says Arpeggio is open source [DECIDED 2026-12-06 by Stephen; mechanics PROPOSED]
*Stephen's requirement:* answers carry "This is open source. Please take a look if you're curious how this works."
Every answer to a Public-scope call, including the NotFound for an unknown or private Board, carries a fixed `about` field holding exactly that sentence and a `source` field holding the repository's URL. Both are constants in code, fixed per deploy.
*Why:* the code is half of what the showcase is for. A fixed sentence addressed to the person, with a link they can check, describes the data and gives no instruction to a model (B6, D-49's rule for Tonic's own words).
