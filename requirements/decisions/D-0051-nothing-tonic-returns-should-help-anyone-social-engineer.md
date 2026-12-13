---
group: "2026-12-06 Tonic"
---

### D-51 Nothing Tonic returns should help anyone social-engineer Stephen or the people around him [DECIDED 2026-12-06 by Stephen; mechanics PROPOSED]
*Stephen's requirement:* what Tonic returns must not be usable for social engineering.
- **The schema has no place for it.** No field for other people (managers, colleagues, clients, family), internal team, system or project names, phone numbers, email addresses, street address or city, date of birth, schedules, travel or availability. Location is a region at most. Dates are months. Contact is links only, to public profiles Stephen chooses; there is no email kind, which also keeps the Owner's sign-in address (D-06, D-34) out of Tonic.
- **The validator catches slips:** email addresses and phone numbers anywhere in the document are rejected, including link labels and link URLs (paths and query strings). Pattern checks can't recognise a colleague's name or an internal codename, so they are a net, not the boundary.
- **Stephen's review is the boundary.** The content source's README carries a checklist (no people, no internal names, nothing that answers a security question, nothing about where he is or when) that he works through before approving a production publish.
- The abuse-case catalogue gains a family for this, walked for every Profile story.
*Why:* a public profile that a model can query exhaustively is a reconnaissance tool if it carries the details pretexting relies on; leaving them out of the schema removes them rather than filtering them.
