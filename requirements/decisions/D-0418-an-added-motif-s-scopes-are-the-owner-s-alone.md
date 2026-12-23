---
group: "2026-12-23 Approving plug-in Motifs (FER-0020 to FER-0023)"
---

### D-418 An added Motif's Scopes come from its approval and are the Owner's alone [PROPOSED 2026-12-23; written by CTR-0012 and FER-0023; amends D-10 and D-379; answers FU-324]
- **Installed Scope.** A Scope that an approved Release file names. It is always Private, and its effect (read or write) is the one the Owner approved. Counterpoint still decides who may hold it: the Owner, for a Motif that is approved now, and nobody else.
- **Never in public.** Not in the policy table, `scopes_supported`, a challenge, an error or a public page. Someone who asks for one gets what an unknown Scope gets, before and after signing in, unless they are the Owner.
- **Chosen per app.** When the Owner connects an app for themselves, the consent page lists the running added Motifs' Scopes with their words, reads ticked and writes not. Ticked ones are added to what the app asked for. The fixed set for the Owner's agents (FER-0017) never holds one, and built-in Private Scopes get no ticks. "Connect without private features" gives only Public Scopes.
- **Tied to one adding.** Every time a Motif is added it gets a new random installation id, and a Grant keeps that id beside the Scope. Removing the Motif therefore takes the Scope away from every app at once, and adding it again gives nothing back until the app connects again.
- **Tied to what was ticked.** The Grant also keeps a digest of the Scope as it was shown: its effect, title and sentence. If an update changes any of them, apps that hold the Scope lose it until they connect again, and the page where the Owner allows the update says so. So a ticked read can never become a write.
- **The rest of the Grant lives on.** D-379 ends a Grant that holds a Scope of a Motif that isn't live. For an Installed Scope, only that Scope is left out. Otherwise removing one small Motif would sign the Owner out of every app.
- **Paused** leaves the Scope out of answers and keeps it in the Grant, so starting the Motif again gives it back.
- **A refresh** of a Grant that holds an Installed Scope answers with the whole Grant, whatever the client names, because the client never asked for that Scope. What counts is decided on each call.
- **A new Tool under a Scope an app already holds**, when the Scope's own words stay the same, reaches that app once the Owner allows the update. The page says so.
- **Never judged as a built-in.** A Scope held under an installation id is judged only as an Installed Scope, never by the policy table. If Polyphony later ships a Motif with the same id, the added one stops, and both Fermata and Cadence leave its Scopes out, whichever is deployed first. Its apps get nothing of the built-in's until they connect again.
*Accepted risk:* someone who can read the Owner's email, but has no code, can reach the consent page and see which Motifs were added. A private Motif's name can say something about its Owner. They can grant themselves nothing.
*Why:* a private Motif shouldn't need a row in a public table to work, and the approval already says everything the row would.
*Alternatives:* show the ticks only after the code (hides the names, at the cost of one more step every week); rows from reviewed config (a deploy for every Motif, and the names in a repository); one Scope for all added Motifs (an app allowed to read the garden could then change anything); keep a Scope whose words changed (the Owner's tick would then stand for something they never read); end the whole Grant.
