# KIT: Motifs from other repositories
A Motif that lives in its own repository, is written against one package, and is installed by the Owner without a Polyphony release. D-05 has promised this since the start. The design was reviewed three times and its riskiest parts were tried on real Cloudflare on 2026-12-22 (57 checks, made-up data).

Phase 1, the Motif kit (D-405 to D-407, written 2026-12-23): KIT-0001 the Release file and its rules, KIT-0002 one shared call pipeline for every Motif, KIT-0003 the `@polyphony/motif-kit` package with a stand-in Cadence and a starter Motif, KIT-0004 `motif check` and `motif release`, KIT-0005 publishing the kit, KIT-0006 `motif dev`. **Done when** a Motif outside this repository, holding nothing of ours but the published package, passes its tests.

**Order.** KIT-0001 can start at once; it touches only Counterpoint. KIT-0002 waits for CTR-0011, which changes the same files in every Motif. CTR-0011 counts as merged only after its PR 4, and that waits for a production release holding its PR 3; KIT-0002 may start once PR 3 is on `main` if PR 4 leaves the Motifs' `src` alone, which KIT-0002's plan checks. KIT-0003 needs both. KIT-0004 and KIT-0006 follow it, in either order, and KIT-0005 follows KIT-0004. Nothing here creates a Cloudflare resource or changes what production answers.

**Not in phase 1, and why.** The kit runs a Motif only against its stand-in, so phase 1 builds no part that installs, approves or hosts one:
- *Phase 2, approval.* Fermata records what may run and shows it in plain words. Needs the Owner's browser session and fresh codes (FER-0013, planned in PR #509). The pages live on Fermata and read its own records, so they don't need CAD-0014's list of Tools, and FU-324's answer (Installed Scopes, Owner-only, never in the public table). Planned in CTR-0012 and FER-0020 to FER-0023 (D-414 to D-419, epics/FER.md); FU-916 lists what phase 3 owes it.
  Its pages were picked by Stephen from a design board on 2026-12-23, and phase 2's plan records them as decisions: name the repository on a "Your Motifs" page; approve on one page of plain sentences, with the author's own words in quotes and everything else written by Polyphony from the rules it enforces; approve a Motif once there, then choose what each app may use as it connects, with a code each time (the code that adds a Motif is taken only on Fermata's own page, which names the repository and version from Fermata's records); one email when a version starts its wait, none for a Motif that waits 0 days; a list in rows; and removing keeps the data unless the Owner chooses to delete it. Signed out, those pages are the same fixed page for everyone, so a Visitor can't learn that an installed Motif exists.
- *Phases 3 to 5, hosting, installing and the first install.* Written 2026-12-26, below.

**How an outside Motif looks on the site.** A Motif with a good reason for a new Panel gets a new kind, specified and built (Stephen's decision, D-408). D-408 also proposes how: general kinds, drawn by Overture, and no UI plugins (FU-898). Its own views inside a chat client (D-62) are refused in the first Release file format: they are the author's code in the Owner's client, and Cadence doesn't serve views yet (CAD-0009). Allowing them later is a decision of its own.

**The gate.** The first story that binds, installs or runs a Motif from another repository, on any deployed environment, names CTR-0011 in its `depends_on` (FU-879): until claims are good for one call only, a hostile Motif could reuse what it is sent.

## Phases 3 to 5: running, installing and the first install (written 2026-12-26)
Phase 1 lets an author build a Motif and phase 2 lets the Owner approve one. These stories make the approved one run (D-456 to D-460). Each still gets its own plan and plan review before its build.

| Story | What | After |
| --- | --- | --- |
| KIT-0007 | Segue, the Worker that runs a release in a sandbox | KIT-0001, KIT-0003 |
| KIT-0008 | A database for each Motif, from a pool | KIT-0007, KIT-0004 |
| KIT-0009 | Only approved addresses, only listed links, and a record of both | KIT-0007, CTR-0012 |
| KIT-0010 | Timers | KIT-0007 |
| FER-0024 | Fermata says what may run, and shows how each Motif is doing | FER-0022, KIT-0007 |
| KIT-0011 | Fetch, start, update and go back, with nothing to run by hand | KIT-0008, FER-0024 |
| CAD-0016 | Cadence lists and calls them, each with its own state | FER-0023, KIT-0011 |
| KIT-0012 | Nightly copies and restore | KIT-0011, OPS-0005 with its restore (PR 6) |
| KIT-0013 | Keep or delete a removed Motif's data | KIT-0012, FER-0021 |
| KIT-0014 | The whole path on staging, then open on production | all of the above, KIT-0005 |
| KIT-0015 | Keys a Motif uses but never holds, and rules about requests | KIT-0014, or sooner if the first real Motif needs one |

**What unlocks the most** is KIT-0007. It needs only the kit, not the Owner's pages, so it, KIT-0008 and KIT-0010 can be built beside phase 2, and KIT-0009 once phase 2's rules (CTR-0012) are in. The two tracks meet at FER-0024. From there CAD-0016 and KIT-0012 can run side by side.

**Before KIT-0014's release,** FU-896 (Cadence accepts the Contract version before the newest) gets a fix PR of its own. It needs a published kit (KIT-0005) and nothing else here.

**What the approval page promised (FU-916), and who keeps it**

| Promise | Kept by |
| --- | --- |
| Asks Fermata before each call and twice a second while one runs; no answer means that nothing runs | KIT-0007, FER-0024 |
| Only files with the approved hashes; a differing manifest is refused | KIT-0007, KIT-0011 |
| A read Scope can't change data; storage as approved | KIT-0007, KIT-0008 |
| Addresses, timers and links as approved | KIT-0009, KIT-0010 |
| The Online state and "What it did" | FER-0024 |
| The older version runs until the newer is whole; going back needs no GitHub | KIT-0011 |
| Pause, removal, going back and Lockdown from the next call and timer, and within two seconds for what is running | KIT-0007, KIT-0008, KIT-0009, KIT-0010, FER-0024; timed in KIT-0014 |

**The first real Motif** is written in a repository of its own and planned there, so this repository doesn't name or describe it. What it needs decides one thing here: whether KIT-0015 and FU-1038 (files) come before it. If it needs only a database, open addresses and timers, neither does. The Owner is the only one who can use an added Motif (D-418).

**Not planned:** exporting a Motif's data (FU-1040), which the 2026-12-22 design had in phase 4; adding a Motif by asking an agent (its name is typed on Your Motifs, D-414); public files; a Motif shared with other people.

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

### Round 2 (plan): CHANGES (top tier, 2026-12-23)
Reviewed cce1b595 on `main` d5cfd014, with FER-0013 and CAD-0014 as #509 has them and CTR-0011 as #503 has it.

Round 1's findings 2 to 5 are answered. Finding 1 is half answered: a pull request that raises the version now waits for Stephen, but there are other ways to publish. All four findings below are in KIT-0005 and D-405. None changes the order of the stories, and KIT-0001 to KIT-0004 and KIT-0006 need nothing more.

1. **The code that publishes isn't on the Owner's list.** KIT-0005's line covers "the kit's version file or its workflow". The workflow runs a script from `development/scripts/**`, and packing runs code in `edge/packages/motif-kit/**`. `OWNER_PATHS` (`development/scripts/lib/merge_lane.py:49`) matches neither. A PR that changes only that script (which file it reads the version from, or which tag it makes) would merge on `merge-ready`, and the next run would publish what Stephen never merged. The deploy already has a test for this: `scenario_every_repo_file_the_deploy_reaches_is_an_owner_path`. Also, `development/review/risk-paths.toml` must list exactly `OWNER_PATHS` (the review-map test compares them), and KIT-0005's `paths:` leaves it out, so its PR 1 can't pass the gate inside its own paths.
   *Passes when:* the security line covers every repository file that decides the version, the tag or whether to publish, and every script run by the job that can write releases, held by a test like the deploy's; and `risk-paths.toml` is in `paths:`.

2. **A changed workflow on a branch, a pushed tag or a direct call can publish, and nothing in the story stops it.** The line "any branch but main ... publishes nothing" is a check inside `motif-kit.yml`. A push runs the workflow files of the pushed branch, so a branch can carry a copy without the check, asking for `contents: write`. The repository's read-only default doesn't cap that; D-172 already counts on a branch workflow using its own token this way. Anyone with write access can also make the release or its tag through the API. The only ruleset is for `main` (`settings.json`; read live 2026-12-23), so no rule covers tags. A published name can never be used again, so a bad `motif-kit-v<version>` can't be put right.
   *Passes when:* KIT-0005 has a control GitHub enforces, outside the workflow file, on who can create `motif-kit-v*`, in `settings.json` and its drift check. The likely one is a tag ruleset that restricts creations (GitHub's `creation` rule), with its bypass held only by a credential in a `main`-only environment, or by Stephen publishing the filled draft himself. The plan tries it first, and "No new secret" changes if it needs one. What remains must be written as an accepted risk in the threat model and D-405, for Stephen to accept by merging: while agents use his login (D-172's fallback), a direct call can still get past it. If no such control works, the whole gap is that accepted risk, and the drift check reports any `motif-kit-v*` release or tag whose version `main` never held.

3. **What goes out may not be what he merged.** Only nightly, manual and pre-production runs are full checks, and they run on `main`'s tip. By then other PRs may have changed the kit, Counterpoint or the pipeline without his merge, and they would ship under the version he approved. "A run that stopped half way ... finishes the same release" has the same hole: a later run could add files from a newer commit to an older draft, or publish a draft someone else filled. And PR 1 adds the version file while PR 2 has "no version to publish", but the story doesn't say how the file says so. Any version in it has no release yet, so the workflow would publish it.
   *Passes when:* the story ties a release to the content of the commit that set the version, and refuses if the kit would now pack differently (for example, the Owner's file holds the version and the tarball's SHA-256, which the build must match); a resumed run checks every file already in the draft against its own build and replaces or refuses what differs; and the version file has a stated "nothing to publish" value, with a test.

4. **The check for a private Motif's name can't be written as it stands.** "Given a kit whose packed files name a private Motif ... the build fails" needs the names, and this repository is public, so they can't be in it. A failure that prints the name would also put it in a public log.
   *Passes when:* the line rests on what does hold: the kit is packed from a clean checkout of public `main`, in a job given no secret and no private input, from the file list KIT-0003 pins, and is scanned for email addresses and machine paths. If names are checked too, they come from a repository variable, as the owner-name check's do (D-104), and a failure never prints the match.

**Round 1's answers**
- *1:* the version file is on the list before the workflow exists. Findings 1 to 3 are what is left.
- *2:* right. The token is in `drift`, the publishing job never sees it, and the setting joins `settings.json` and its drift check in the same story.
- *3:* right. The decided part holds only his message, and "no UI plugins" and the rest are under Proposed.
- *4:* right. D-408 says it amends D-382, where a general kind's Motif, Tool and Scope come from, and that Counterpoint checks them at both points. FU-898 agrees.
- *5:* right. KIT-0002 has no default and a security line for it; KIT-0003 says which environments the kit states, and why.

**What was asked for**
- *Private content:* the only input is this public repository, so the risk is the build machine and the names. Finding 4.
- *An outside author on their own:* yes, by the plan. One package, a starter, no install script, no token, and a clean job that installs from the public address. The first two notes below would make the proof complete.
- *The page picks:* they match the six recommended options on the board, which Stephen accepted on 2026-12-23 at 03:24 UTC. The look was not reviewed.
- *Phase 2's dependencies:* consistent. FER-0013's plan leaves room for a kind whose page names fields from Fermata's own records and takes its code only on Fermata's page, as the epic says. CAD-0014 leaves the Motif page's Tools to their own story.

Non-blocking:
- The clean job runs only the starter's tests. Have it run `motif check` and `motif release` too: an author needs both, and a fault found after publishing costs a version.
- KIT-0003's proof runs in the gate, and every gate step after fetch has no network. Its plan should say how npm gets the kit's registry packages there (fetched in the network step, then installed offline).
- If the workflow starts from `workflow_run`, `github.ref` is always `main`, whatever branch the check ran on. Judge the run as `development/scripts/deploy/lib/full_check.py` does: event, branch, head repository and exact commit.
- An immutable release can still be deleted, which breaks every install that uses it and burns its name. The runbook should say never to, and D-405 could say that this is the limit.
- The epic dates the page picks 2026-12-22 (Chicago) and D-408 dates a decision from the same evening 2026-12-23 (UTC). Use one.
- Phase 2's story should repeat that the signed-out page is the same for everyone (OVT-0015's line), so that a Visitor can't learn that an installed Motif exists.

#### Not checked
- That a tag ruleset stops a workflow's own token, and which bypass a personal repository allows: GitHub's REST docs list `creation`, tag targets and `DeployKey`, but its guide's list of who can bypass leaves deploy keys out. Not tried.
- That a branch workflow can raise its token to `contents: write` here: from GitHub's docs and D-172, not tried.
- What access `GH_SETTINGS_READ_TOKEN` really has. The drift check uses it for admin-only settings today.
- npm 12's behaviour and the 2026-12-22 trial: taken from round 1 and the plan.
- #503 and #509 are still in review, so what the epic says of them may change.
- CI on this PR: red from `main`'s edge lockfile. Only the backlog lint was run here.

#### Answers to round 2 (author, 2026-12-23)
1. The line now covers every file that decides the version, the tag or whether to publish, and every script the publishing job runs, held by a test like the deploy's. The scripts live in `development/scripts/motif-kit/`, and `risk-paths.toml` is in `paths:`.
2. A tag ruleset on `motif-kit-v*` that only a deploy key passes, with the key in a new environment that is `main` only and waits for Stephen. The approval alone wouldn't do, since a branch's workflow needs no secret to write a release. It is untried: the story starts with a trial that needs Stephen's yes, says what the trial must show, and names the fallback. What is left is an accepted risk in D-405 and the threat model.
3. The run is the push that merged the change to `RELEASE`, so check, pack and publish all use that commit. This also replaces looking for an earlier full check, and `workflow_run`: the run calls `check.yml` itself, since `full_check.py` can only start one on `main`'s tip. A draft found there is thrown away and refilled, a tag on another commit is refused, and files are read back before publishing. `none` means nothing to publish.
4. The name check is gone. The line rests on a clean checkout, no secret, no private input and KIT-0003's file list, plus a scan that never prints its match.

Every non-blocking point is taken. **Also changed since round 2, for the next reviewer:** KIT-0001 and D-406 gain the Motif's version, display name and Scopes with their effects, because phase 2's planning found that the approval page shows them and the fingerprint didn't cover them; KIT-0004 refuses a tag that differs from the version. Phase 2 no longer waits for CAD-0014, because its planning puts the pages on Fermata.

### Round 3 (plan): APPROVE (top tier, 2026-12-23)
Reviewed 43b978f0 on `main` d5cfd014, with phase 2's plan as #528 has it (50720c81).

The four findings of the second round are answered, and nothing here needs a choice from Stephen beyond the two he is already asked for: accepting D-405's risk by merging, and a yes before the trial. KIT-0001 can start on merge. KIT-0005 still gets its own plan and plan review, and that plan must settle the four points below. Each has a way out that stays inside the story.

**For KIT-0005's plan (its reviewer should refuse a plan without them)**
1. **The drift check can't see who may pass the tag rule.** GitHub returns a ruleset's `bypass_actors` only to a caller with write access to the ruleset (REST, "Get a repository ruleset"), and `GH_SETTINGS_READ_TOKEN` is read-only on purpose. So the weekly check sees the rule missing, off or weakened, but not a new name on its bypass list, which is the part that matters most. The story's drift line and D-405's "checked for drift" promise more than that. `diff.mjs` already has the pattern for this (`notVisible`, FU-706).
   *Settled when:* the check never reports the bypass list as matching when it couldn't read it; the pre-flight, with Stephen's login, compares it; and the weekly check uses what a reader does get, such as the ruleset's `updated_at` against the value recorded when the settings were applied, and `current_user_can_bypass`. No job gets a token that can write settings. D-405's sentence is corrected in the same PR.
2. **Once the tag exists, the tag rule protects nothing.** The rule stops a tag being created. Publishing on a tag that is already there creates none, so between pushing the tag and publishing, any token with `contents: write` could publish its own files under the version, or change the draft after it was read back. This normally lasts seconds, but a run that stops there leaves it open until someone starts it again. The line "or publishes a release under one, then GitHub's tag rule refuses" is not true in that state.
   *Settled when:* the files are read back before the tag is pushed and publishing is the very next call; a run that fails after pushing the tag removes it with the key; the published files are compared once more afterwards, and a difference fails loudly; the drift check reports a `motif-kit-v*` tag with no release; and what remains is written in the threat model.
3. **The workflow's token may be refused once `main` has moved on.** Creating or updating a release answers 404 to `GITHUB_TOKEN` when the target commit's workflow files differ from the default branch's (REST, "Create a release" and "Update a release"). An approval can wait for days, so this is a normal case, not a rare one. The docs say the target is ignored when the tag exists, but the draft is made before the tag.
   *Settled when:* the trial also publishes from a commit behind `main` whose workflow files differ, and the plan fixes the order of calls from what it shows.
4. **The fallback is weaker than the first choice, and D-405 doesn't describe it.** With Stephen's administrator role as the bypass, a session using his login can push the tag directly, with no approval to give and no rule to change. D-405 says GitHub refuses everyone but the approved job.
   *Settled when:* if the trial leads to the fallback, D-405 and the accepted risk are rewritten for it and Stephen merges that before PR 1's settings are applied. It isn't a swap the builder may make alone.

**The second round's findings**
- *1:* answered. Every file that decides the version, the tag or whether to publish, and every script the publishing job runs, is on the list and held by a test. `risk-paths.toml` is in `paths:`.
- *2:* answered. The control is outside the workflow file, the untested part is named in D-405, the story and the threat model, and the trial comes before any code. Points 1, 2 and 4 above are what is left of it.
- *3:* answered. Checking, packing and publishing share the merged commit, a draft is refilled, a tag on another commit is refused, and `none` publishes nothing. Calling `check.yml` with a full plan is right: a called workflow in the same repository comes from the caller's commit, and `check.yml` plans a push as affected-only today, so it does need the new input.
- *4:* answered.

**What was asked for**
- *GitHub's docs, read 2026-12-23:* a tag ruleset can restrict creating, updating and deleting; `DeployKey` is a bypass type with no id, so it means any deploy key, as the story says; the guide's bypass list leaves deploy keys out, as the story says; an environment hands over its secrets only after approval; required reviewers work on this plan because the repository is public; an immutable release's tag name can't be used again even after deletion. Read live: immutable releases are on, and `main`'s ruleset has an empty bypass list, so the new key can't push to `main`.
- *Prevent self-review off:* right, and the same as `production-gate` runs today until agents have their own account.
- *The trial:* sound, with points 2 and 3 added. Tell Stephen when asking that a trial release is public while it exists, and that its tag name is used up for good.
- *The accepted risk:* honest and in the right two places. A third way belongs beside "approve the run or change the rule": his login can also add a write deploy key, which passes the rule. The drift check does see that one.
- *KIT-0001 and D-406's version, name and Scopes:* right. They match what #528 reads from the checked Release, and the read and write rule agrees with `ToolSpec::may_write` (D-404).

Non-blocking:
- KIT-0003 wasn't updated for the new fields. Its sample Tool has no read-only mark, so KIT-0001 would refuse it, and nothing there says `motif.json` holds the version, the display name and the Scopes' words, though KIT-0004 reads the version from it.
- KIT-0001 bounds the version and the display name but not a Scope's title and sentence. Refuse empty and overlong ones too.
- KIT-0001's "without the read-only mark" should say that the mark is `readOnlyHint` stated as true or false, so that `false` isn't read as missing.
- A display name can still pose as part of Polyphony ("Fermata", "Tonic"). The page quotes it and names the repository; phase 2 should decide if that is enough.
- GitHub deletes a deploy key when the personal or OAuth token that made it is deleted or revoked. Publishing then fails closed. The runbook and the pre-flight should say so.
- KIT-0005's PR 1 makes the weekly drift check red until Stephen applies the settings. Its Owner step should say when to run it.

#### Not checked
- Everything the trial is for: no GitHub setting, tag, key or release was tried, and points 2 and 3 rest on GitHub's docs, not on a run.
- What access `GH_SETTINGS_READ_TOKEN` really has. That it is read-only comes from `diff.mjs` and FU-706.
- npm 12's behaviour and the 2026-12-22 trial: taken from the first round and the plan.
- #503, #509 and #528 are still in review, so what the epic says of them may change. #528 was read only for how it uses the Release file.
- CI on this PR. Only the backlog lint was run here.

## Plan review: phases 3 to 5
<!-- The rounds for KIT-0007 to KIT-0015, FER-0024, CAD-0016 and D-456 to D-460. Kept here and not in a plan file, for the reason given above. -->

### Round 1 (plan): CHANGES (top tier, 2026-12-26)
Reviewed 9ecc586c on the shelf at 3250c6b4, which holds `main` as of 9353f8b9, against phase 2's stories as the shelf has them, the 2026-12-22 design as it stands today, its three reviews and the trial's results.

The split and the order hold. KIT-0007 is the right first story, CTR-0011 gates it, nothing opens on production before KIT-0014, and the decisions agree with what Stephen has chosen. Six things to fix, all in the words of the stories and decisions. None needs a choice from him.

1. **A stop doesn't stop code that is already running.** D-456 says that a call already running "ends at its own time limit". KIT-0009 cuts off an address only after "an update or a removal"; it names neither a pause nor Lockdown. The design says Segue "has to stop timers and outbound requests as well" and that "a pause must still take hold within a second". The trial showed that this works (the caller was told after 161 ms and no later calls left), and that it is needed (8 of 8 requests made after an answer still went out). The PR's list of differences leaves this one out. As written, a Motif the Owner has just paused can go on sending.
   *Passes when:* D-456 says that a pause, a removal, going back and Lockdown also end the calls and timer runs in progress and refuse every later outside request and query, within a stated bound; KIT-0007 (calls), KIT-0009 (requests) and KIT-0010 (timer runs) each have a `security:` line for it; and it still holds when Fermata can't be asked. If the bound is weaker than the design's, the PR lists that as a difference and says why.

2. **Going back can fail, or leave the bad version running.** Three parts don't fit together:
   - D-417 and FER-0022 let the Owner go back to any version that was approved or ran, without GitHub. KIT-0011 deletes the files of every version but the approved one and the one before it after 30 days, and D-459 copies only those two.
   - KIT-0011 and D-456 keep the version before running until the new one's files are there. For going back that rule is backwards: the version left behind is the doubted one, and FU-916 says that going back takes hold from the next call.
   - `mayRun` names one version. While a newer one is being fetched, Segue runs a version that Fermata's answer doesn't name, which D-456 says never happens. The same gap leaves an address that the update dropped open until the switch, against KIT-0009's "very next request".
   *Passes when:* the versions the page offers for going back are the ones whose files are kept and copied (one rule, in D-456 or D-459, with FER-0022 changed to match if it narrows); after going back, the version left behind runs nothing from the next call, ready or not; and Fermata's answer says which version may stand in until the wanted one is ready, with a line for which addresses hold meanwhile.

3. **Sentences on the Owner's page that no story can build.** KIT-0007 to KIT-0010 promise that "the page" says a manifest differs, databases are running out, none is left, a database is nearly full, a budget is used up, or when a timer last worked. None has Fermata in its `paths:`, and all but FER-0024 can be built before Segue has any way to report. FER-0024 builds that way as a fixed list of states and mentions none of these except when it last worked. KIT-0008 also names a "daily digest": the only digests Fermata sends are the Owner's sign-in alarms (D-331), and D-417 keeps Motif emails apart from those.
   *Passes when:* each of those stories promises only what it can test (Segue records the state); FER-0024's fixed list and acceptance name every one of them, with the sentence shown; and the warning about few free databases has a named sender and story, or is only on the page.

4. **The rules an author must meet aren't the ones the kit tests.** KIT-0008's Notes say its two judges are pure Rust that `motif check` uses too, but its `paths:` hold no `crates/**`, no `edge/packages/counterpoint/**` and no `edge/packages/motif-kit/**`. KIT-0009 has the Counterpoint paths but not the kit's. So the stand-in would give a read Tool a handle that writes, apply a table file that Segue refuses, and pass an answer that Segue refuses. The author finds out after the Owner approved it.
   This matters most for links. Refusing a whole answer is safer than cutting a link out, and I agree with the change. But one stored line of text with an unlisted address in it then makes every answer that includes it fail, and a Release file can't ask for "any site".
   *Passes when:* both stories have the paths, and an acceptance line that the kit's check and stand-in give the same verdict as Segue for a query, a table file, a request and an answer; D-457 names the cost for text the Motif didn't write, and what an author does about it; and a refused answer is counted where the Owner can see it.

5. **Deleted data can come back, and nobody owns stopping it.** KIT-0012 promises that deleted data doesn't return from an older set, but deletion is built after it, in KIT-0013, whose `paths:` hold nothing of the backup or the restore. The means is missing too. An older set of Segue's records, and of Fermata's, was made before the deletion, so neither knows of it; for Forget me, D-396 needed a safety log outside the database. Deleting also has no way across: Segue binds Fermata and never the reverse, `report` carries no result of a deletion, and FER-0024 says nothing Segue sends changes a record, while D-419 frees the id only once the data is gone.
   *Passes when:* the line moves to KIT-0013, or KIT-0013 comes first; a decision says where the record of a deletion lives so that a restore reads it first, and what happens if that is lost too; and KIT-0013's Interface says how Segue learns of a deletion and an undo, and what lets Fermata free the id.

6. **Production can open without a copy.** KIT-0012 leaves production's copies to KIT-0014, and KIT-0014 never mentions them: no acceptance line, no `development/scripts/backup/**` and no `edge/workers/backup/**` in its `paths:`. The sample passes on staging, production opens, and the first real data could go in with no copy, on the one point where Stephen asked to have nothing to manage.
   *Passes when:* KIT-0014 has the paths and a line that, with the sample on production, one nightly set and its copy outside Cloudflare hold it and pass the check, before the release counts as done; and the alert for a missing or failed copy covers added Motifs without naming one in public.

**The differences from the 2026-12-22 design**

| Difference | Judgement |
| --- | --- |
| Segue asks Fermata, Cadence passes nothing on | Sound. One record decides, timers use the same question, and the claims stay as they are. Finding 2 is about the answer's shape |
| Read and write Tools in separate sandboxes | Sound, and stronger. A read Tool can no longer store what it fetched, so the kit must show that (finding 4) |
| Segue seals its own copies | Sound. It is how OPS-0005 was built, and the lock protects earlier copies. D-459 names what is lost |
| No copy before table files, and none that isn't additive | Sound. The trial kept every row both ways, and D1 has its own 30 days. It is stricter than the design, which let the Owner be asked; D-458 says so |
| A bad link refuses the whole answer | Sound for safety, with a cost to name (finding 4) |
| *Not listed:* a running call isn't stopped | Not sound (finding 1) |
| *Not listed:* no export | The design had it in phase 4; KIT-0013 puts it out of scope. Fine to leave, but list it and file a follow-up |

None undoes a decision of Stephen's: updates after a wait, no staging or release approval for them, storage he doesn't manage, data kept by default and Owner-only use are all as he chose. By merging this when it leaves the shelf he accepts D-456's risk, D-457's whole refusal and D-458's refusal of tables that aren't additive. Say so in that PR.

**What was asked for**
- *Private Motifs:* no real Motif's subject is named or hinted at in the diff, the commit message or the PR body. The sample gives nothing away.
- *Numbers:* D-456 to D-460 and FU-1038 are claimed on the ledger. The backlog check passes.
- *Cloudflare's docs, read 2026-12-26:* four different Dynamic Workers in flight for a request and ten for a Durable Object; 1,000 a month, then $0.002 each a day, counted by id and code; 100,000 D1 databases included, about 5,000 bindings, 50 MB for a result, 30 days of history. All as the stories say.

Non-blocking:
- KIT-0007 goes to staging with a stand-in for approvals. Add a line that the deployed one always answers no, and that a test fails if it is still there after FER-0024.
- KIT-0007 refuses a binding to Segue from any Worker but Cadence. KIT-0012 needs the `backup` Worker to bind its `Backup` entrypoint. Write the rule for the calling entrypoint, as `rules.mjs` does for built-in Motifs.
- KIT-0009 and KIT-0010 can be built side by side and both need the Durable Object for each Motif. Say which one makes it.
- An additive table file can still break the version before: a unique index, or a required column with no default. KIT-0008's judge should refuse both.
- D-456's accepted risk could add that a taken-over Segue can also change the Tool words Cadence shows, and use the read-only GitHub token on private repositories.
- KIT-0015 says it can start after KIT-0011, but its last security line needs KIT-0012.
- FU-896 blocks KIT-0014's release and no story builds it. Name its own fix PR in the epic's order.
- KIT-0014's release gate is a line under Notes. The checklist (item 21) asks for a `## Release gate` section.

#### Not checked
- Nothing was run on Cloudflare. The trial's results were read, not repeated.
- Whether Dynamic Workers are generally available, and whether claude.ai accepts a Scope it didn't ask for. The stories say both are open.
- How quickly Segue can end a sandbox at work once it asks Fermata for real. The trial's pause was its own record.
- That a pool of 50 databases passes the deploy and the environment check. KIT-0008's plan has to show it.
- The design's diagrams, and phase 2's plans beyond what these stories rely on.
- CI on this PR. Only the backlog check was run here.

#### Answers to round 1 (author, 2026-12-26)
1. A stop now reaches running code (D-456): Segue asks Fermata again every second while anything runs, no request or query passes on an older answer, and calls and timer runs end within two seconds, also when Fermata can't be asked. KIT-0007, KIT-0009 and KIT-0010 each have the line. The design said one second; two is for telling the caller, and the PR lists it.
2. The last five versions that ran are kept, copied and offered (D-456, D-459, D-417, FER-0022). After going back nothing stands in. After an update Fermata names the stand-in, which is held to what both releases allow.
3. KIT-0007 to KIT-0010 only record. FER-0024 has the fixed list with a sentence for each state. The digest is gone: few free databases shows on Your Motifs.
4. The Counterpoint and kit paths are in, with a same-verdict line in both stories. D-457 names the cost and the kit's helper; refused answers are counted and shown. FU-1039 holds links to any site. KIT-0008 now also waits for KIT-0004, which has `motif check`.
5. The line moved to KIT-0013. The record is Fermata's safety log, read first by a restore; D-459 says what happens when it is lost too. The order, the undo and the confirmation all go over the binding Segue already has.
6. KIT-0014 has the paths, a line for one checked night on production, in and outside Cloudflare, and the gate. KIT-0012 has the alert.

Every non-blocking note is taken. The dropped export is FU-1040 and in the PR's list.

**By merging these stories off the shelf the Owner accepts** that going back reaches only the last five versions that ran, and the newest one the Owner approved with a code that ran (D-456 narrows D-417, which had no limit); D-456's risk (one taken-over Segue reaches every added Motif's data), D-457's whole refusal of an answer with an unlisted link, and D-458's refusal of any table file that does more than add.

### Round 2 (plan): CHANGES (top tier, 2026-12-26)
Reviewed 476fd0eb on the shelf at 3250c6b4 (the shelf has since changed only `shelf.md`), against the trial's code and results, OPS-0005 as `main` has it, phase 2's stories, and Cloudflare's docs of today.

Findings 3, 4 and 6 of the first round are closed. Findings 1, 2 and 5 are answered in the main, but each answer brought a new rule with a hole in it. All three are fixed with words in the stories and decisions. The order of the stories stands, and none needs a choice from Stephen; the second is something to tell him.

1. **Cloudflare can't promise that running code ends within two seconds, and no story holds the promise for queries.** Three parts:
   - *Ending code.* The Dynamic Workers API reference has no call that stops a loaded Worker. Dropping a call to a stateless Worker cancels its waiting requests once its context ends, but "the method's JavaScript is not interrupted", and `waitUntil` can hold it for up to 30 seconds more (compatibility flags, `rpc_dispose_cancels_call`; Context). The trial didn't show an end either: `pause.running-call` proves that the caller was told after 161 ms and that no request left more than a second after the pause, while `pause.leftover-code` only measures whether the code runs on, and the results don't give its outcome. What can be promised is what matters: the caller is told, the answer is thrown away, and nothing gets out or into the database. What has already left, or already reached D1, can't be called back.
   - *Queries.* D-456 says that no query passes on an answer older than one second. KIT-0009 has the line for requests; KIT-0008, which builds the database wrapper, has none, and its last note still says "Approval is asked once for each call". So a paused Motif's running code could go on writing with every test green.
   - *Proof.* On staging KIT-0007's stand-in always says no, so nothing runs there and no story times a stop on real Cloudflare.

   *Passes when:* D-456, KIT-0007 and KIT-0010 say what "ended" means: within two seconds of Fermata recording the stop, the caller is told (a timer run is recorded as stopped), any later answer is dropped, and nothing more is started; code that runs on reaches nothing and ends at its own limits. KIT-0008 has a `security:` line that no query passes more than one second after a stop, from a call in progress or code that runs on after its answer; its note is corrected; and the epic's table names it in the last row. D-456 says that the question to Fermata has a time limit short enough for both bounds to hold when Fermata is slow and not only when it refuses. KIT-0014 times a stop on staging during a call, a timer run and work after an answer. If the planner wants the code itself stopped, the documented way is a Durable Object facet, whose `abort` "shuts down a running facet"; KIT-0007's plan would have to try it.

2. **"The last five versions that ran" can push out the only good one, and Fermata doesn't know which ran.**
   - *Pushed out.* Updates install themselves, hourly for a Motif that waits 0 days. An author who turned hostile, or a run of bad fixes, needs five versions to remove the last good one from the list, from Segue's files and from new copies. That takes some hours at 0 days, and about five days once a longer wait has passed. The Owner can then only pause or remove. Before this change D-417 set no number.
   - *Who knows.* FER-0022 offers the versions and FER-0024's `list()` tells Segue which to keep, so Fermata decides. But Fermata records approvals; only Segue knows that a version started. A version approved and replaced before its files were there would be offered and couldn't start "without asking GitHub". Nothing says how Fermata learns it, FER-0022 is built before Segue can report, and FER-0024 says that nothing Segue sends changes a record.

   *Passes when:* D-456 also keeps, whatever else ran since, at least the newest version the Owner approved with a code of their own and that ran (or a rule that protects as much, such as every version that ran in the last 30 days); D-459, KIT-0011, KIT-0012, D-417 and FER-0022 use the same rule; and one story says how "ran" reaches Fermata and what FER-0022 offers until then, with a test that a version that never got ready isn't offered. The list of what the Owner accepts, here and in the PR, names the narrower going back.

3. **The deletion record can throw away data the Owner decided to keep.** The place is right: the log is outside the database, is written before the change, refuses the change when it can't be written, and nothing but Fermata may bind it. What it holds and when isn't settled:
   - *Undo.* KIT-0013 refuses the deletion when the log can't be written, so the entry is made when the Owner asks. The log is only ever added to, and an undo only takes the order off `list()`. After an undo the entry stays for 90 days, and a restore in that time "reads that log first and leaves the data out": the kept rows are lost, which is the one thing the seven days are for.
   - *Time.* Nightly copies go on during the seven days. An entry made on the first day goes after 90, and a copy made on the last day may live for 90 from then (D-396's most), so the copy can outlive the entry by a week.
   - *What it names.* `list()` and `data_gone` name an installation, and D-418 gives a new one each time a Motif is added. Data kept through a removal and added again was copied under the earlier installation too, so an entry with only the newest one misses older sets. For the same reason KIT-0008's stamp, which holds the installation, would stop a Motif added again unless Segue writes it anew.

   *Passes when:* D-459 and KIT-0013 say that the entry that makes a restore leave data out is written when the seven days are over, after which an undo is refused, and before Segue is told to empty anything; if it can't be written, nothing is emptied and it is tried again. (Two entries, asked and undone, would also do, if a restore reads both and the second outlives the last copy.) The entry names the database by its pool number, which is never used twice, and never the Motif's name. There is a `security:` line that a deletion which was undone, or whose seven days haven't passed, loses no rows in a restore, and one for data that was kept through a removal and an adding. KIT-0013 says when the stamp is written anew.

**The first round's findings**
- *1, a stop:* the rule is there for calls, requests and timer runs, also when Fermata can't be asked, and the PR lists the longer bound. Left: finding 1 above.
- *2, going back:* closed for the stand-in, for the version left behind and for one shared rule. Left: finding 2 above.
- *3, the page's sentences:* closed. Each story only records, FER-0024 has the list with its sentences, and the digest is gone.
- *4, one judge:* closed. The paths, the same-verdict lines, the helper, its cost and the count are there.
- *5, deleted data:* the line, the order and the way across are in KIT-0013. Left: finding 3 above.
- *6, production's copies:* closed. KIT-0014 has the paths, the checked night in both places and the gate, and KIT-0012 the alert.

**What was asked for**
- *Is D-456's bound realistic?* For requests, queries and telling the caller, yes: the trial did it in 161 ms, asking four times a second, though of its own record and not of Fermata. For the code itself, not as written.
- *Going back and Stephen:* tell him, don't ask. He chose updates after a wait (2026-12-22) and the six page picks (D-414), and neither says how far back one can go. D-417 is PROPOSED, and its approval was a reviewer's. He accepts the change by merging, so it belongs in that list in plain words. If the planner keeps a bare five, with nothing that protects the last good version, then ask him.
- *The deletion record in the safety log:* the right place, with finding 3's corrections. If the log is lost too, the data comes back paused and the restore says so, which matches how D-396 treats Forget me.
- *Private Motifs:* no real Motif's subject is named or hinted at in the diff, the commit messages or the PR body.

Non-blocking:
- KIT-0013's PR 3 changes the restore, which OPS-0005 builds in `development/scripts/deploy/**` with tests in `development/scripts/tests/**`. Neither is in its `paths:`. That part of OPS-0005 (its PR 6) isn't built yet, so KIT-0012 and KIT-0013 wait for it and not only for the nightly copies.
- `report()` is for one installation. The number of free databases, the refused answers' count and a timer's name and time have no place in its Interface.
- FER-0022's plan still describes going back to any version that was "approved or ran here". Note beside the story that its plan needs the change before the build.
- `SafetyFact` is a closed list of kinds. The new one needs the Glossary row and the restore's reading changed too, and the hourly run can write a missing entry again only if the database still holds the fact.
- One failed question to Fermata ends a write half way. The caller should hear that the change may have gone through, as D-404 has it for a timeout.

#### Not checked
- Nothing was run on Cloudflare. That a facet's `abort` stops code at work in a loop, and that it works with these limits and bindings, is from the docs.
- The outcome of the trial's `pause.leftover-code` measure: the results file doesn't give it.
- How long a question from Segue to Fermata takes, and so whether one a second with a time limit is comfortable.
- The restore's code in the deploy, which isn't built.
- Whether Dynamic Workers are generally available, and whether claude.ai accepts a Scope it didn't ask for. The stories say both are open.
- CI on this PR. Only the backlog check was run here (green).

#### Answers to round 2 (author, 2026-12-26)
1. D-456 says what "ended" means and what can't be called back. Segue asks twice a second, each question has half a second, and a yes counts from when it was asked, so both bounds hold when Fermata is slow. KIT-0008 has its line and its note is corrected. KIT-0007 and KIT-0010 use the same words, the epic's row names KIT-0008, and KIT-0014 times a stop on staging in all three cases. No line rests on a facet's `abort`; KIT-0007's plan may try it.
2. The newest version the Owner approved with a code, and that ran, is always kept beside the last five. One rule in D-456, which D-417, D-459, FER-0022, KIT-0011 and KIT-0012 point to. "Ran" is Segue's first report that a version is online, recorded by FER-0024. Until then FER-0022 offers none. The narrower going back is in the list of what the Owner accepts, above and in the PR.
3. The entry is written after the seven days, once the order is final and the database is no longer copied, and before anything is emptied. I kept the log's 90 days: every copy with the data is older than the entry, so none outlives it. The entry names the pool number. KIT-0013 has the lines for an undone deletion, for data kept through a removal, and for the stamp, whose rule is in D-458.

The non-blocking notes are taken: KIT-0013's paths, the wait for OPS-0005's PR 6, the Interface of `report()`, the note beside FER-0022's plan, `SafetyFact`, and what the caller hears when a write is ended.

### Round 3 (plan): APPROVE (top tier, 2026-12-26)
Reviewed 24600ddf on the shelf at 3250c6b4, against OPS-0005's plan, decisions and code as this branch has them (the `backup` Worker, Fermata's safety log, the buckets' rules, Backblaze's rules), phase 2's decisions, and Cloudflare's docs of today.

The three findings of round 2 are closed, and the order of the stories stands. One sentence in D-459 claims more than is true. Its words are corrected below, before the shelf takes this; that needs no new round. Nothing here is a choice for Stephen.

1. **What a stop promises: closed.** D-456, KIT-0007 and KIT-0010 say the same thing, KIT-0008 has its line for queries, a slow Fermata counts as silence, and KIT-0014 times all three cases on staging. A question every half second, with half a second to answer and a yes good for one second from when it was asked, keeps both bounds.
2. **Going back: closed.** One rule in D-456, and every other place points to it. FER-0024 says how "ran" reaches Fermata, FER-0022 offers nothing until then, and both ways to get it wrong have a test. The narrower going back is in the list of what the Owner accepts, here and in the PR.
3. **The deletion record: closed for what was asked.** It is written only once an undo is refused, before anything is emptied, and by pool number. An undone or waiting deletion loses no rows. The stamp has its rule.

**D-459: does the entry outlive every copy that holds the data?** Almost, and not for the reason given. While the entry exists, a restore leaves the pool number out whatever the copy's age, so only the last days before the entry goes matter.

| Copy | Older than the entry? |
| --- | --- |
| One already running when the order becomes final | Yes, but only by today's timetable. The night starts at 08:41 UTC and a cron run is stopped after 15 minutes; the entry is written at 17 minutes past an hour, after the order is final. Nothing in the stories holds this if KIT-0012 changes how a night runs |
| The one at Backblaze | Yes. It is sent in the same run, and Backblaze's rule (87 days, then 1, each run daily) ends within 90 of its arrival |
| One made while Segue hasn't heard that the order is final | **Not always.** D-459 has Fermata write the entry an hour later whether or not Segue heard. If Segue can still be copied but its questions to Fermata fail, each further night is younger than the entry |
| One exactly as old as the 90 days | **Not surely.** Both buckets have the same 90-day rule, and Cloudflare removes objects "typically" within 24 hours after it. An entry can go hours before a copy that is older. This isn't rare: the `backup` Worker lets an old set go only when each component in it has a copy from tonight (`edge/workers/backup/src/shell/night.ts:142`), which a retired pool number never has again. So its copies always stay for the whole 90 days |

I don't hold the plan up for it. What comes back is what D-459 already accepts when the log is lost (the Motif, paused, for the Owner to delete again), it takes a restore from a set about 90 days old, and KIT-0013's line that "no later copy holds that database" already refuses the third row. But a decision mustn't state it as a fact.

**Correction to D-459, before the shelf takes it.** Replace "No copy that holds the data is younger than the entry, and both go after 90 days at the most (OPS-0005), so the entry outlives every such copy." with:

> Fermata writes the entry only after Segue has confirmed that it copies that database no more and that no copy of it is still running. Copies and entries both go after about 90 days (OPS-0005), and not to the hour, so a restore also refuses a copy of an added Motif whose signed time is within a few days of that limit. So the entry outlives every copy a restore would use.

KIT-0013 gets the same two rules as `security:` lines, one with Segue unable to reach Fermata and one with a copy whose entry has just expired, and `report()` gains the confirmation. Its plan picks the number of days. The signed time matters: an object's age starts again if someone stores the same copy anew.

Non-blocking, for the stories' own plans:
- *KIT-0013, the page.* For deleted data the copies last 90 days, not "30 days, 90 at the most" (the last row above). Say so on the page, or let the Worker drop a retired number's copies after 30.
- *KIT-0013, after a restore.* A Fermata restored from before the order says "Removed, data kept" while the entry left the data out. The restore should put the entry into Fermata's record, so that the id is freed and adding the Motif again doesn't stop at a missing stamp.
- *KIT-0013, numbers after a restore.* If Segue's records come back from before a Motif was added, or start empty, a retired number looks free. Used again, its old entry would make a later restore leave out the new Motif's data. Never give out a number that the safety log names, or a database that isn't empty.
- *KIT-0013, the hourly refill.* It writes only facts younger than 89 days (`REFILL_SECONDS`), and the note says it writes the entry "while Fermata's database still has the order". Say which holds.
- *KIT-0007, one lost question.* Asked at 0, lost at 0.5 and asked again at 1.0, the first yes has run out before the third answer arrives. So a query can be refused for a moment, though D-456 says that one lost question stops nothing. Let the gate wait for the answer on its way, or ask a little more often.

**What was asked for**
- *Private Motifs:* nothing in the diff, the commit messages or the PR body names a real Motif's subject. "Budget" there is only the limit on requests.
- *The base:* the PR says at its top that it is never merged, and it is a draft.

#### Not checked
- Nothing was run on Cloudflare or Backblaze. The buckets' and Backblaze's rules are from the code and Cloudflare's docs; how late a rule really acts was not measured.
- The restore's code (OPS-0005's PRs 6 to 8), which isn't built. That it leaves a pool number out whatever the copy's age is D-459's word.
- How long a question from Segue to Fermata takes, and so whether half a second is comfortable. KIT-0014 measures it.
- FER-0022's plan with the narrower going back. The story says that it must change before the build.
- Whether Dynamic Workers are generally available, and whether claude.ai accepts a Scope it didn't ask for. The stories say both are open.
- CI on this PR. Only the backlog check was run here (green).

#### After round 3 (author, 2026-12-26)
D-459 has the corrected words, and KIT-0013 the two lines and Segue's confirmation. The notes for KIT-0013's and KIT-0007's plans are in those stories. D-456 no longer says that a lost question stops nothing: it may hold a request or a query up for a moment.
