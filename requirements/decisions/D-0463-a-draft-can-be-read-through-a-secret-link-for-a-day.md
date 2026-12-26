---
group: "2026-12-26 Agents use the Owner's Tools (FUG-0018, FUG-0019, FER-0026)"
---

### D-463 A draft can be read through a secret link for a day [the link DECIDED 2026-12-26 by Stephen; mechanics PROPOSED; written by FUG-0019; amends D-383's "drafts never served"; adds to D-10 and D-394]
- **The link.** `/draft/<secret>`, 256 random bits, made by Fugue from the configured origin. It ends after 24 hours. Fugue keeps only the secret's SHA-256, with the draft's name and version.
- **What it opens.** That version of that draft, read-only, and only while it is still the draft. After a change, a publish or a discard it says so and shows nothing.
- **How it is read.** Overture asks Cadence, and Cadence calls a Tool whose Scope, `fugue:preview`, has the Reach `Page` (D-429's; the first story to land brings it). No token can hold such a Scope, so no app sees or calls the Tool.
- **Nothing is kept.** No Copy, no KV, no browser or edge cache, no log of the address.
- **Everything shows.** The page holds every word and address that publishing would make public.

*Why:* the Owner reads on whatever device is at hand. A sign-in there would be the slow step this is meant to remove.
*Accepted risk:* anyone who gets the link can read that one draft until it ends: from the chat's history, the browser's history, or a preview service of an app it is pasted into.
*Alternatives:* the draft's text in the chat only (an agent could show other words than it publishes); a page behind the Owner's sign-in (FER-0013, not built); no change of Reach and a Public Tool instead (every visitor's app would list a Tool it can't use).
