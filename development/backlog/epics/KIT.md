# KIT: Motifs from other repositories
A Motif that lives in its own repository, is written against one package, and is installed by the Owner without a Polyphony release. D-05 has promised this since the start. The design was reviewed three times and its riskiest parts were tried on real Cloudflare on 2026-12-22 (57 checks, made-up data).

Phase 1, the Motif kit (D-405 to D-407, written 2026-12-23): KIT-0001 the Release file and its rules, KIT-0002 one shared call pipeline for every Motif, KIT-0003 the `@polyphony/motif-kit` package with a stand-in Cadence and a starter Motif, KIT-0004 `motif check` and `motif release`, KIT-0005 publishing the kit, KIT-0006 `motif dev`. **Done when** a Motif outside this repository, holding nothing of ours but the published package, passes its tests.

**Order.** KIT-0001 can start at once; it touches only Counterpoint. KIT-0002 waits for CTR-0011, which changes the same files in every Motif. CTR-0011 counts as merged only after its PR 4, and that waits for a production release holding its PR 3; KIT-0002 may start once PR 3 is on `main` if PR 4 leaves the Motifs' `src` alone, which KIT-0002's plan checks. KIT-0003 needs both. KIT-0004 and KIT-0006 follow it, in either order, and KIT-0005 follows KIT-0004. Nothing here creates a Cloudflare resource or changes what production answers.

**Not in phase 1, and why.** The kit runs a Motif only against its stand-in, so phase 1 builds no part that installs, approves or hosts one:
- *Phase 2, approval.* Fermata records what may run and shows it in plain words. Needs the Owner's browser session and fresh codes (FER-0013, and CAD-0014's list of Tools the Owner's pages may use, both planned in PR #509), and FU-324's answer (Installed Scopes, Owner-only, never in the public table).
  Its pages were picked by Stephen from a design board on 2026-12-22, and phase 2's plan records them as decisions: name the repository on a "Your Motifs" page; approve on one page of plain sentences, with the author's own words in quotes and everything else written by Polyphony from the rules it enforces; approve a Motif once there, then choose what each app may use as it connects, with a code each time (the code that adds a Motif is taken only on Fermata's own page, which names the repository and version from Fermata's records); one email when a version starts its wait, none for a Motif that waits 0 days; a list in rows; and removing keeps the data unless the Owner chooses to delete it.
- *Phase 3, hosting.* A Worker (working name Segue) loads each approved release into its own sandbox and stands between it and everything else; Cadence learns to route to it. Needs FU-744 (verifying keys an outside Motif can get) and amends D-02, D-10, D-34, D-46, D-47, D-60, D-61 and D-379 in its own decisions. Request-level address rules, secrets and private files join the Release file here, with the part that enforces them.
- *Phase 4, installing, updates and copies.* Builds on OPS-0005.
- *Phase 5, the first private Motif.*

**How an outside Motif looks on the site.** A Motif with a good reason for a new Panel gets a new kind, specified and built (Stephen's decision, D-408). D-408 also proposes how: general kinds, drawn by Overture, and no UI plugins (FU-898). Its own views inside a chat client (D-62) are refused in the first Release file format: they are the author's code in the Owner's client, and Cadence doesn't serve views yet (CAD-0009). Allowing them later is a decision of its own.

**The gate.** The first story that binds, installs or runs a Motif from another repository, on any deployed environment, names CTR-0011 in its `depends_on` (FU-879): until claims are good for one call only, a hostile Motif could reuse what it is sent.

## Plan review
<!-- This PR plans an epic and has no plan file. The rounds are kept here, not in `plans/KIT-0001.md`, where an APPROVE would read as KIT-0001's own plan being approved before it is written. Each story still gets its own plan and plan review. -->

### Round 1 (plan): CHANGES (top tier, 2026-12-23)
Reviewed 4b961f87 on `main` d5cfd014, with CTR-0011's plan at 0f653e4b (#503).

The shape holds: one package, one static file judged in Counterpoint, the shared pipeline first, nothing from outside running in phase 1, and CTR-0011 as the gate. Five things to fix. All are changes to words in this PR; none changes the order of the stories.

1. **Nothing makes a kit version wait for Stephen.** D-405 says raising the version "is a PR that waits for Stephen, and his merge is the approval", and KIT-0005's PR 2 "waits for Stephen". But the merge lane decides that from `OWNER_PATHS` (`development/scripts/lib/merge_lane.py:49`), which matches neither `edge/packages/motif-kit/package.json` nor `development/runbooks/motif-kit.md` nor `README.md`. A version bump labelled `merge-ready` would merge without him, and the workflow would then publish a public release whose tag name can never be used again.
   *Passes when:* KIT-0005 has a `security:` line that a PR changing the kit's version is the Owner's merge, held by the lane's own rules (or by an environment he approves), and it is in place no later than the PR that adds the workflow.

2. **KIT-0005's check that immutable releases are on can't run with the access the story allows.** The line says the workflow "refuses before making a release" when the setting is off, and the Notes say "No new secret", only `GITHUB_TOKEN` with `contents: write`. GitHub's `GET /repos/{owner}/{repo}/immutable-releases` needs "admin read access to the repository" (REST docs, read 2026-12-23), and a workflow's `permissions:` has no administration entry to grant. The setting is also in no code: `development/scripts/repo-settings/` never mentions it, so it was checked once by hand and the weekly drift check wouldn't notice it going off.
   *Passes when:* the story says which credential reads the setting and in which job (`GH_SETTINGS_READ_TOKEN` exists, in the `drift` environment), kept apart from the job that writes the release, or changes the line to something the token can show. Either way the setting joins `settings.json` and its drift check, in this story or a numbered follow-up.

3. **D-408's DECIDED part says more than Stephen did.** His whole message (2026-12-23) is: "I think the New Panel kinds makes sense. With agents doing all the building if a Motif has a good reason for a new panel it can be spec'd and built." That supports: a Motif with a good reason for a new Panel gets a new kind, specified and built. "There are no UI plugins" is the title, and so reads as the DECIDED principle, but it is our reading of his choice, not his words. The quote also leaves out his first sentence, the one that makes the choice. The conditions for a good reason (all five, including that another Motif could use the shape), general kinds only, and never on a published Page are ours too.
   *Passes when:* the title and the DECIDED part state only what his message supports, with the message quoted whole; and "no UI plugins", together with the rules above, is plainly PROPOSED, so that he accepts it knowingly by merging. KIT.md's and the PR body's one-line versions follow.

4. **D-408 changes D-382, and says it only extends it.** D-382 defines a Panel kind as naming "the Motif it shows, the one read Tool it calls" and the Scope that Tool needs. A general kind names none of the three. That is what lets Counterpoint refuse a Page that would call an arbitrary Tool, so it matters what replaces it.
   *Passes when:* the entry says it amends D-382's definition, and says (there or in FU-898) where the Motif, the read Tool and the Scope of a general kind come from and who checks them.

5. **"The same rule as built-in Motifs" for environments is two rules.** KIT-0003 says the kit accepts every environment "by the same rule as built-in Motifs". Echo, Antiphon and the template serve only `local` and `staging` (`motif-echo/src/domain/config.ts:7`), which is how D-18 keeps Echo out of production; Tonic, Fugue and Repertoire also serve `production`. KIT-0002's Interface lists what each Motif gives the shared package, and the environments it serves aren't on it, so a single default would either open Echo and Antiphon in production or close the other three.
   *Passes when:* KIT-0002's Interface has each Motif state the environments it serves, with no default, and KIT-0003 says which ones the kit states.

**What was asked for**
- *D-408 against Stephen's message:* findings 3 and 4.
- *Dependence on CTR-0011:* right. KIT-0002 and KIT-0003 name it, the epic holds FU-879's gate for the first story that binds, installs or runs an outside Motif, and D-407 agrees with its Contract 0.2.2.
- *The first private Motif's subject:* not named or hinted at in the diff, the commit message, the PR body, any branch's files or any issue or pull request found by search. The sample (`garden`) gives nothing away.

Non-blocking:
- KIT-0006 is the only `type: security` story in the backlog with `model_tier: mid`. AGENTS.md's table puts security at the top tier, and a loopback server that a web page can try to reach is a security surface. Make it `top`.
- CTR-0011 counts as merged only after its PR 4, which waits for a production release holding its PR 3. So KIT-0002, and everything after it, waits for a production approval. Say so in the epic, or say that KIT-0002 may start once CTR-0011's PR 3 is on `main` if PR 4 leaves the Motifs' `src` alone.
- `development/architecture.md:59` ("Private Motif repos depend only on a tagged Counterpoint (OQ-06)") and the Glossary's Counterpoint row ("private Motifs pin a version") still say what D-405 replaces. D-405 "refines" D-05 in its title and "replaces" a DECIDED sentence of it in its text; "amends" is the accurate word.
- KIT-0002 should name two things a shared pipeline could lose: Fugue's closed answer is decided before the claims are kept for the log line, so that line can't carry the Subject (`motif-fugue/src/shell/motif.ts`), and Antiphon's extra `refused_chat` log outcome.
- KIT-0001's address line covers the host but not the path. Add `..`, percent-encoding, a backslash, a query and a fragment, since the approved text and the enforced prefix must mean the same thing.
- KIT-0005 also needs to find a passed full check on the commit and production's Contract version. Its plan should name the read permissions and the source for each. Only nightly, manual and pre-production runs are full (D-363), so a merge alone won't trigger a release.
- When #503 merges, the CTR epic conflicts and KIT-0002's and KIT-0003's "(not yet written)" lines in `readiness.md` go stale.

#### Not checked
- The 2026-12-22 trial's results, including the 340 KB kit: read, not run again.
- That the starter's tests pass under npm 12, which leaves the install scripts of `workerd` and `esbuild` unrun; I only repeated the `allow-remote` result (npm 12.2.3: a tarball address is refused by default and installs with `root`), not the case of one further down the tree.
- Cloudflare's Dynamic Workers pages, which only phase 3 relies on.
- That a workflow's own token is refused by the immutable-releases endpoint: taken from GitHub's docs, not tried in a run.
- CI on this PR: red from `main`'s edge lockfile, so only the backlog check was run here (green).

#### Answers to round 1 (author, 2026-12-23)
1. The version gets its own file, added to `OWNER_PATHS` in KIT-0005's PR 1, before the workflow exists; a `security:` line pins it.
2. A first job in the `drift` environment reads the setting with `GH_SETTINGS_READ_TOKEN` and hands on yes or no. The setting joins `settings.json` and the drift check in the same story.
3. D-408's decided part is his message, whole. The rest is marked proposed.
4. D-408 amends D-382, and says where a general kind's Motif, Tool and Scope come from and that Counterpoint checks them.
5. KIT-0002 has each Motif state its environments with no default; KIT-0003 says which the kit states.

Every non-blocking point is taken too. Added since round 1: Stephen's page picks, under phase 2, and FER-0013 and CAD-0014 as phase 2's dependencies.
