---
group: "2026-12-23 Motif kit (KIT)"
---

### D-408 A Motif with a good reason for a new Panel gets a new Panel kind, specified and built [DECIDED by Stephen 2026-12-23; everything under Proposed is PROPOSED; written by KIT-0001; amends D-382's definition of a Panel kind]
**Decided.** Stephen's message in the project chat, whole: "I think the New Panel kinds makes sense. With agents doing all the building if a Motif has a good reason for a new panel it can be spec'd and built."

**Proposed**, as our reading of that and what follows from it:
- **No UI plugins.** Neither Cadence nor Overture loads anyone else's code or descriptions. D-382's list of kinds stays closed and in Counterpoint, and a new kind is an Overture story.
- **General kinds, which amends D-382.** D-382 has a kind name its Motif, its one read Tool and the Scope that Tool needs. That list is public, so it can't name a private Motif. A general kind names only a shape (a list, say) and what an answer in it must hold. For an installed Motif the other three come from the release the Owner approved: the Motif is the release's, the Tool is one its Release file pairs with the kind, and the Scope is the one the manifest gives that Tool. Counterpoint checks the pairing when it checks the Release file (the Tool is in the manifest and marked read-only) and again when a page is planned, so no page can name a Tool of its own choosing. The kinds D-382 lists don't change.
- **How to ask.** An issue, or a backlog PR, in this repository, holding: the question a person answers by looking, a made-up answer in the shape wanted, and why no kind on the list will do. It never names a private Motif or describes its subject.
- **A good reason** is all of these: a person would rather look than ask; no kind on the list can show it, even with the Tool's answer reshaped; another Motif could use the shape; it only reads; and it can be said in words as well.
- **Until the kind exists** the Motif uses the closest kind there is, or shows nothing on the site. Its Tools give an agent the complete answer either way (D-62), and no page shows a placeholder.
- **Who sees it.** An installed Motif's Scopes are Owner-only, so its Panels are too: they appear only in the Owner's signed-in view (OVT-0013), and for anyone else they are absent as D-382 defines it. They are never placed on a published Page: `fugue.page` is a Public Tool that returns a Page's Panels, so the Page itself would name the Motif.
- **Not in the kit yet.** The Release file has no field for Panels until something draws them (D-406). FU-898 holds that work.

*Why:* agents build a well-specified kind quickly, so a plugin system would be one more thing to approve, update and secure for little gain; and one renderer keeps one look, one escaping path and one accessibility bar.
*Alternatives:* a Motif's own screen in a sealed frame on the site (free-form, but its code runs in the Owner's browser and could draw a false sign-in); kinds installed as descriptions made from Overture's parts (no code, but a second kind of plugin to manage, and it can't draw what Overture has no part for).
