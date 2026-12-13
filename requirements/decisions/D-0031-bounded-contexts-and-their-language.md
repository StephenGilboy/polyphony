---
group: "2026-12-06 principles"
---

### D-31 Bounded contexts and their language [PROPOSED 2026-12-06, applies P-2]
| Context | System | Its core words |
| --- | --- | --- |
| Contract | Counterpoint | Tool manifest, Scope, Scope claims, Contract version |
| Gateway | Cadence | Tool call, routing, visibility, Last used |
| Access | Fermata | Visitor, Owner, Subject, Sign-in link, Grant, Revocation, Audit log |
| Profile | Tonic | profile section, answer |
| Ranking | Job Ranker | rubric, criterion, weight, must-have, option, score |
| Site | Overture | connection page, chat |
Each context owns its model and storage. Only ids and Counterpoint types cross a boundary. A word means one thing inside its context; the Glossary lists it under that context. Stories name their context, and their Goal and acceptance lines read in its language, so an owner who doesn't read code can follow them.
*Why:* P-2. The contexts already existed as Workers; naming them makes the language explicit and keeps a word from drifting between contexts.
