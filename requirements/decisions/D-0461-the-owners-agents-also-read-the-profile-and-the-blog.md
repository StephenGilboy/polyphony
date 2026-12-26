---
group: "2026-12-26 What the Owner's agents can read (FER-0025)"
---

### D-461 The agents' set also holds `tonic:read` and `fugue:read` [the two read Scopes DECIDED 2026-12-26 by Stephen; mechanics PROPOSED; written by FER-0025; amends D-345's Agent Grant and D-449]
- **The set.** An Agent Grant holds exactly `fugue:read`, `repertoire:propose`, `repertoire:read`, `repertoire:shelf` and `tonic:read`. It still never holds `repertoire:curate` or any other Scope that can publish.
- **Both are Public.** Any Visitor's app already gets them, so the set reaches nothing that isn't public already.
- **All or nothing, as before.** The question is shown, and the set given, only where Tonic, Fugue and Repertoire are all live; D-449 asked that of Repertoire alone. No part of the set is ever given alone. By D-379 an Agent Grant is refused, and ends at its next refresh, when any one of the three stops being live. So holding back or rolling back Tonic or Fugue now ends the agents' connection too, Lessons and Shelves included, and the Owner connects again afterwards.
- **The day it changes.** An Agent Grant made before is no longer exactly the set. It still holds its three Scopes, `repertoire:shelf` and `repertoire:propose` included, until it is revoked or ends. A refresh that names other Scopes narrows only the new access token, never the Grant, and a later refresh can get all three back. It never gains the two new ones. The Owner revokes it and connects the app again.

*Why:* the Owner's agents share one connection with the Owner's own chats. With the narrow set, that connection couldn't read the Owner's public profile or Posts, although any stranger's could.
*Alternatives:* every Public Scope (adds `fugue:respond` and `repertoire:join`, two writes that no agent of the Owner needs); every Public read (adds `cadence:read`, which tells which Motifs are up, and `arpeggio:read`, whose Motif isn't live on production: neither is about the Owner's profile or blog, and each Motif in the set is one more that can end the connection); telling the Owner to answer "No, only me" (agents then can't keep Sketches or propose); the set minus the Motifs that aren't live (what a Grant means would differ between environments, and D-449's exact match would go).
*Amended 2026-12-26 by D-464 (PROPOSED):* from FER-0026 the set also holds `fugue:read_private` and `fugue:write`, and only claude.ai is given it unasked.
