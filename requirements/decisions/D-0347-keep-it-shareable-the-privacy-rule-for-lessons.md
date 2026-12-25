---
group: "2026-12-13 Repertoire"
---

### D-347 Keep it shareable: the privacy rule for Lessons and Sketches, and who checks it [PROPOSED 2026-12-13; starts from the Owner's "keep it shareable" list; applies D-51, D-06, D-104]
**The rule.** A Lesson or a Sketch never holds: details or names of customers, clients, family, colleagues or other people; street addresses, phone numbers or email addresses; account, zone, resource, project or installation ids; hostnames or addresses of private systems; secrets, tokens, keys or anything shaped like a credential; machine, network or device details; where the Owner is or will be (D-51); the private names, findings or exposures of other projects; anything another organisation would consider internal. Evidence describes private evidence in words that don't identify it.
**Where it is checked, and by whom.**
1. **The shareable net, in `repertoire-core`**, on every write and again on approval: email addresses, phone numbers, IP addresses, UUIDs and 32-hex ids, credential patterns (the same rules as Tonic's net, D-51), links to hosts off the allowlist, and the Owner's private-term list (config, never committed). It refuses and names the rule. A net: it can't recognise a person's name or a codename.
2. **The proposing agent** checks its draft against the shareable checklist (a neutral copy ships in `development/samples/repertoire/`) and says so in the Proposal.
3. **A reviewer** reads the draft before it is proposed: for a Polyphony story the draft sits in the PR notes, which are already public, and the story's code Reviewer checks it against the checklist; in another project, that project's Reviewer does. For the seed batches, a separate privacy pass runs before import (REP-0010).
4. **The Owner's Approval** of the exact text is the boundary (D-345). The approval view puts the net's near-misses first.
- **Sketches** get the same net but no review: they are never public, but a leaked Agent Grant reads every Shelf, so they must be safe to lose.
*Why:* the logs already show that private detail creeps into lessons written in the moment; three cheap layers in front of the one that counts (the Owner reading it) catch most of it before it costs the Owner's attention.
*Alternatives:* the Owner as the only check (every slip costs the Owner's attention, and approval fatigue sets in); a model-based PII classifier in the Worker (another model reading untrusted text; the eval set can tell later whether the net misses enough to need one).
*Amended 2026-12-24 by D-451:* the net no longer refuses a link for being off a fixed list; a new site has a plain shape, goes through both nets and needs the Owner's own tick.
