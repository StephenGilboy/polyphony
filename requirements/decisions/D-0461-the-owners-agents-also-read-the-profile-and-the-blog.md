---
group: "2026-12-26 What the Owner's agents can read (FER-0025)"
---

### D-461 The agents' set also holds `tonic:read` and `fugue:read` [the two read Scopes DECIDED 2026-12-26 by Stephen; mechanics PROPOSED; written by FER-0025; amends D-345's Agent Grant and D-449]
- **The set.** An Agent Grant holds exactly `fugue:read`, `repertoire:propose`, `repertoire:read`, `repertoire:shelf` and `tonic:read`. It still never holds `repertoire:curate` or any other Scope that can publish.
- **Both are Public.** Any Visitor's app already gets them, so the set reaches nothing that isn't public already.
- **All or nothing, as before.** The set is offered only where Tonic, Fugue and Repertoire are all live. No part of it is ever given alone.
- **The day it changes.** An Agent Grant made before is no longer exactly the set. It keeps its three Scopes until its next refresh, which narrows it to those its client names. The Owner revokes it and connects the app again.

*Why:* the Owner's agents share one connection with the Owner's own chats. With the narrow set, that connection couldn't read the Owner's public profile or Posts, although any stranger's could.
*Alternatives:* every Public Scope (adds `fugue:respond` and `repertoire:join`, two writes that no agent of the Owner needs); telling the Owner to answer "No, only me" (agents then can't keep Sketches or propose); the set minus the Motifs that aren't live (what a Grant means would differ between environments, and D-449's exact match would go).
