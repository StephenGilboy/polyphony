---
group: "2026-12-19 Composed views (OVT-0010)"
---

### D-381 Overture owns every view; Motifs stay headless [principle DECIDED by Stephen 2026-12-19 (project chat: "It makes sense for Overture to just own all the UI work ... It keeps the Motifs headless and agent first while allowing custom views to be created which could combine all the motifs data"); mechanics PROPOSED; written by OVT-0010; extends D-117's "who renders what" to every Motif; amends D-62's "Web pages only when needed"]
- **Every web page on the site is Overture's.** A Motif never owns a route (D-02), never sends markup, and ships no page CSS or scripts. It exposes its data through its own Tools; Overture renders that data with its own pure functions in the site's look (D-88). D-117 said this for Fugue; it now holds for every Motif.
- **Views can be composed.** One page may show data from several Motifs (the Owner's profile from Tonic, the latest Posts from Fugue, the chat box and the MCP URL from Overture itself). How a page is made of parts, and how parts the viewer can't see disappear, is D-382; how it degrades when a Motif doesn't answer is D-384.
- **Agents stay first.** Everything a page shows is also reachable through Tools, so an agent never needs the page. A page is one more way to look at data a Motif already serves, never the only way (D-62's rule, kept).
- **What changes in D-62.** "A Motif gets an Overture page only when something can't be done in a chat client, by its own story and decision" becomes: a Motif's data reaches a web page through a Panel kind (D-382), added by an Overture story, and the Owner decides where it shows by writing Pages (D-383). No new decision is needed per page.
- **What doesn't change.** In-agent views (MCP Apps, D-62, D-63) are not web pages: they run in the visitor's own client and are served through Cadence. They stay as D-62 and D-63 say; FU-796 asks whether Overture should build those too.
*Why:* one renderer means one look, one escaping path and one accessibility gate for the whole site, and a compromised or buggy Motif can at worst send bad data, never markup on the main origin. Motifs stay small and agent-first.
*Alternatives:* each Motif ships its own page fragments (one escaping path per Motif, markup from many sources on one origin); Motif subdomains (D-117 alternatives; more hosts, more certificates, more routes).
