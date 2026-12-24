---
group: "2026-12-24 Repertoire Evidence sites (REP-0021)"
---

### D-451 Evidence sites grow from published Lessons, and Repertoire's four numbers are in code [DECIDED 2026-12-23 by Stephen (the direction: settings the app can hold leave the deploy config, sites as Source labels with a tick of their own, the four numbers into code); mechanics PROPOSED; amends D-344, D-345, D-347, D-348 and D-349]
- **Known sites.** The sites that published Lessons link to, as far as the caller may see them, plus any starting sites in config (`evidence_hosts`, now optional). Worked out on each call, never stored. A name with and without a leading `www.` is one site; any other subdomain is a site of its own.
- **A new site.** A link to a site that isn't known is allowed on a Proposal. The name is plain ASCII with no `xn--` label, short enough for a box to name whole, not one with an ending kept for special use or common on private networks, and goes through both nets.
- **The Owner confirms each by name.** Every new site has its own box in the approval form, and the core refuses to publish without it. The box is also needed before a public Lesson links to a site that no public Lesson links to yet, in approving and in widening.
- **Lists still show no proposed text (D-345).** They give a new site's place and the known sites close to it.
- **Four numbers are constants:** 200 open Proposals in total, 25 Proposals in one import, 15 minutes for an open form, 180 days for an unread Sketch (D-348's default). They are not D-06 limits today: only the Owner's own client meets the first three, two of those already say their number when they refuse, and none slows a guess or caps a cost. For the open Proposals this holds only until agents can propose. Then REP-0004 must keep agents' open Proposals, all Grants together, below the total, so that a stolen Grant can't fill it and block the Owner's import. That cap, and those per Grant, stay out of the repo.
- **Safety checks stay in the deployed config:** private terms and security Themes.
*Why:* a link to a new site needed a secret changed and a deploy, though the Owner reads and approves every link. What the fixed list guarded against is a look-alike or hostile site going public unread, so the name gets a box of its own.
*Alternatives:* one box for all new sites (its title can't name them, so one could go unread); any site with no box (D-344's reason for a list still holds); an Owner Tool that adds sites (approves the same name twice); the numbers in a settings table (nobody has needed to change them without a code change nearby).
