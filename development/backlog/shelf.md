# The planning shelf

Reviewed stories that are ready to build and wait for their turn. This branch is not merged as a whole and has no PR. `main` has no copy of this page.

## How it works

1. **On.** A plan joins when its last plan review is APPROVE and its author has pushed the story update. Its PR becomes one commit here, `shelf(<ID>): reviewed plan from #<n> at <sha>`. `readiness.md` is never part of that commit: it is regenerated. Clashing story numbers, and plans that contradict each other or touch the same story, are settled before the plan joins. Then its PR is closed with a link here.
2. **Off.** When a builder is free, the plan is read against `main` as it is that day: what merged since *Checked at*, and every decision and dependency it names. Every commit here named `shelf(<ID>)` for that story, oldest first, is cherry-picked onto a branch from `main`, `backlog-lint.py --write` is run, and a small PR says what the Owner accepts by merging. The Owner merges it, and the build starts from `main`.
   - Nothing it relies on changed: the review stands.
   - Something it relies on changed: the plan is fixed and gets a fresh plan review before that PR.
3. **Sweep.** Weekly, and after a big change on `main`: merge `main` in, compare each plan with what merged since its *Checked at*, and mark it current, fix, re-review or drop. A dropped plan is the Owner's call.

A decision here is a proposal. It counts for nothing until its PR is on `main`. A build never starts from this branch, and no plan here may be used as if it were agreed.

## On the shelf

In the order they should come off. *Checked at* is the `main` commit the plan was last compared with.

| # | Story | Reviewed | From | Decisions, follow-ups | Waits for | Checked at |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **(coming off in #599)** FER-0017 The Owner can give an app exactly the agents' Scopes (nothing selected at the start, picked) | round 3 | #531 | D-449, picks up FU-326 | nothing: FER-0014's PRs are all on `main` (#592) | 5302f9dd |
| 2 | REP-0008 How an agent session holds the Agent Grant | round 3 | #512 | D-420 | OPS-0005, which edits the same incident page; its PR 2 also waits for a Fermata story | 5302f9dd |
| 3 | **(coming off in #595)** CAD-0008 Motif status as a Tool, the Owner's switch as a command | round 2 | #523 | D-433, FU-929 | nothing: CTR-0011 PR 3 is on `main` (#591); Stephen's yes to a read-only staging trial, before PR 3 | 5302f9dd |
| 4 | OPS-0008 One spend ceiling for every model call | round 2 | #508 | D-421 | OVT-0012, the status page, which Stephen put first (D-434) and which has no plan yet; PLAT-0025 PR 2 for its PR 3 | 5302f9dd |
| 5 | OVT-0004 The connection page (layout A, picked) | round 2 | #516 | D-422, FU-919 | nothing for PRs 1 and 2; a plan fix and its review (D-425, below) and OVT-0011 PR 5 for PR 3 | 5302f9dd |
| 6 | INFRA-0009 Tokens are checked against their specs | round 3 | #521 | D-424 | OPS-0005 PR 5 for PR 1; a green drift run and OPS-0007 PRs 1 to 3 for PR 2 | 5302f9dd |
| 7 | OVT-0014 The chat's attack and fair-question evals | round 3 | #504 | none | nothing | 5302f9dd |
| 8 | TON-0006 Public GitHub projects in Tonic | round 3 | #521 | D-423 | nothing | 5302f9dd |
| 9 | KIT-0001 The Release file, judged by Counterpoint | epic, round 3 | #506 | D-405 to D-408, FU-896 to FU-898 | its own plan and plan review; then nothing | 5302f9dd |
| 10 | OVT-0002 Agent discovery: llms.txt, AI Catalog, MCP Server Card | round 3 | #515 | D-413 | nothing for PRs 1 to 4, but PR 4 waits until PR 3 is live on production and PR 5 until PR 4 is; OVT-0011's /pages routes for PR 6 | 5302f9dd |
| 11 | ACC-0005 The accessibility page (layout B, picked) | round 3 | #520 | D-427, FU-925 | OVT-0002 PR 1 and OVT-0011 PR 5 | 5302f9dd |
| 12 | **(coming off in #598)** REP-0006 The poisoning eval set and canary Lessons | round 3 | #514 | D-432 | nothing for PR 1; OVT-0014 PR 1 for PR 2. Its PR 1 alone unblocks REP-0004 | 5302f9dd |
| 13 | REP-0016 Search Lessons by meaning (also writes REP-0017 and REP-0018, which have no plan of their own yet) | round 3 | #526 | D-411, D-412, FU-920 | nothing for PR 1 (FU-894 merged in #529); OPS-0008's limits, and Stephen's spend cap for `repertoire-search`, for PR 2 | 5302f9dd |
| 14 | FUG-0010 The blog's reading pages and feeds | round 3 | #522 | D-438 to D-440, FU-931 to FU-935 | OVT-0011 PR 5; FUG-0017 on production for PR 4 | 5302f9dd |
| 15 | FER-0013 The Owner's sign-in in the browser, and a code that confirms what was shown | round 3 | #509 | D-426 | nothing | 1d622358 |
| 16 | FER-0019 A mailed code before a new authenticator or backup codes | round 3 | #509 | D-441, FU-939 | FER-0013 PR 4 | 1d622358 |
| 17 | FER-0018 Every app the Owner connects waits for a code (chosen by Stephen) | round 3 | #531 | D-443, closes OQ-25 | FER-0017 and FER-0019 | 5302f9dd |
| 18 | CAD-0014 The Tools the Owner's own pages may use | round 2 | #509 | D-429 | FER-0013. Can run beside FER-0019 | 1d622358 |
| 19 | REP-0015 Repertoire keeps the Owner's review and publishes the confirmed list | round 3 | #509 | D-435 | CAD-0014; REP-0020 (being built), and a short plan review for its label box, below | 1d622358 |
| 20 | OVT-0015 Your Lessons, the approval page (design picked) | round 3 | #509 | D-436 | a plan fix and its review (D-425 and D-450, below); REP-0015; FER-0019 live on production for PR 6; REP-0004 and REP-0006's live report for PR 8 | 1d622358 |
| 21 | CTR-0012 The rules for approving a Motif from another repository | round 3 | #528 | D-416 to D-418 | CTR-0011 PR 4, KIT-0001 | 1d622358 |
| 22 | FER-0020 Your Motifs: look one up and approve one version | round 2 | #528 | D-414, D-415, FU-914, FU-916, FU-917 | FER-0013, CTR-0012 | 1d622358 |
| 23 | FER-0021 Pause, start again and remove a Motif | round 2 | #528 | D-419, FU-918 | FER-0020 | 1d622358 |
| 24 | FER-0022 A Motif's updates: wait, tell, install, go back | round 3 | #528 | D-417 | FER-0021 | 1d622358 |
| 25 | FER-0023 Which added Motifs each app may use | round 3 | #528 | D-418 | FER-0022, FER-0017, CTR-0011 PR 4; **a question for Stephen first**, below | 1d622358 |
| 26 | ACC-0004 The daily live sweep: **not ready to build** | round 2 | #520 | D-427 | OVT-0002 PR 6, FUG-0010 PR 4, Pages and Posts published on production, FU-724 | 5302f9dd |

### Reviewed, waiting for Stephen's choice

Nothing here starts until Stephen has chosen.

| Story | Reviewed | From | Decisions, follow-ups | The choice | Checked at |
| --- | --- | --- | --- | --- | --- |
| FER-0011 Passkeys for Owner steps: the study, with FER-0015 and FER-0016 proposed | round 3 | #518 | D-410, FU-904, FU-905 | passkey first and then authenticator codes off, a passkey beside codes, or codes only | 5302f9dd |

### Reviewed as an epic, each story still to be planned

#506's review covers the Motif kit's design and the order of its stories, not a plan for any one of them. Each gets its own plan and plan review before a build. They come off the shelf together, in #506's one commit, when KIT-0001's turn comes.

| Story | Waits for |
| --- | --- |
| KIT-0002 One shared call pipeline | nothing but its own plan: CTR-0011 PR 3 is on `main` (#591) |
| KIT-0003 The Motif kit package | KIT-0001, KIT-0002 |
| KIT-0004 `motif check` and `motif release` | KIT-0003 |
| KIT-0006 `motif dev` | KIT-0003 |
| KIT-0005 Publish the kit: **not ready to build** | KIT-0004; a plan that settles the four points in its Notes; the Owner's yes to a trial on the repository's settings |

## Things to know before taking one off

- **INFRA-0009 and TON-0006** share one commit. **OVT-0014** shares its commit with PLAT-0024, whose plan is on `main` (#562): take OVT-0014's own files and the notes on FU-839 to FU-842. To take one alone, take its own files from the commit (its plan, story, decision and epic row).
- **OPS-0008 and #504** both change ANT-0004 and FUG-0006. The shelf holds both changes; whichever comes off second will show a small conflict there. Keep both, and `main`'s two lines from ANT-0006's plan (#563).
- **ANT-0009 can't merge while FU-093 is open** (Forget me reaching each Motif). FU-093 has no story yet.
- **OVT-0014 and OPS-0008** both correct boundary B17 in the threat model, and **PLAT-0024** edits the same file. The later build adapts.
- **REP-0008** needs FER-0017 for its PR 2. Merging REP-0008's plan is not a yes to its step 1, which needs the Owner's own words.
- **REP-0008** also gained `depends_on: OPS-0005` here: both edit the leaked Grant page, and `runbook-check.py` wants an order. #512 lacks that line and fails the backlog step without it.
- **D-424** (INFRA-0009) was claimed on the ledger under TON-0006, the ID in #521's title. Use that ID with `numbers.sh check-claims`.
- **INFRA-0009's** plan changed after its approval where round 3 asked for it (expired tokens are replaced, never renewed). Its PR 1's code review checks those points one by one.
- **#506** takes the number B27 in the threat model. A plan that says "the next free number" (OPS-0008, TON-0006) takes the one after whatever is on `main` by then, and adds its entries to `development/threat-proofs.toml`, with the file in the story's `paths:`. Neither plan says so yet.
- **OVT-0002 comes off before #520's commit**, whose texts cite D-413. Published Pages are listed by default, which Stephen decided on 2026-12-23. The rest of D-413 is proposed.
- **OVT-0004, OVT-0002 and ACC-0005** each add rows to Overture's routes, page list and handler. The later build rebases.
- **OPS-0008** has two commits here: the plan, and notes for its PR 3 from PLAT-0025's review.
- **OVT-0004** has two commits here: the plan, and Stephen's pick of layout A. The pick covers the layout only. D-422 is still proposed.
- **KIT-0001** has three commits here: the epic's plan, one hand-written line in `readiness.md` that `--write` doesn't make, and B27's entries in `development/threat-proofs.toml` with FU-993, which `main`'s lint asks of every boundary since #577.
- **REP-0006** comes off after OVT-0014 or with it: its story depends on it, and the backlog step fails without it. It also edits REP-0004 on top of REP-0008's changes, so it comes off after REP-0008 or shows a small conflict there. Keep both.
- **REP-0006 after D-434.** REP-0013 is withdrawn: OVT-0015 opens `propose` on production and REP-0019 the Shelf Tools, each on a current live report (D-432). REP-0006's commit gives REP-0004 that line and adds D-432 to REP-0019. Cherry-picked, it conflicts in REP-0013's page: keep `main`'s. #509 and #526 also edit the REP epic page.
- **CAD-0008's merge decides three things** that Stephen hasn't accepted yet: Disable and Enable from the terminal only for now, D-433 (it amends D-61, D-160, D-379 and D-385), and its new accepted risk.
- **CAD-0008's last commits** add CTR-0011 to its `depends_on`, and take the sentence that tells builders to wait for it out of `readiness.md`'s hand-written line. The rest of that line stays. D-061 then carries two amendments, D-433's and D-434's.
- **CAD-0008 comes before OPS-0008** because OVT-0012 (the status page) needs its PR 2, and Stephen put the status page before the spend limit (D-434). Nothing in the build itself makes OPS-0008 wait for OVT-0012.
- **CAD-0008 and OVT-0004** can land in either order. If OVT-0004 is first, CAD-0008's PR 2 adds its `visitorTools` file to `paths:`.
- **CAD-0008** also adds CAD-0015 (a page for the same switch), which has no plan yet. It edits MUI-0002, OPS-0005, FU-065, OVT-0012, the CAD epic page and the model cost spike page.
- **FER-0011 needs Stephen's own merge**, because it carries D-410. *Passkey first, then codes off:* FER-0015 (three PRs) comes after FER-0013, FER-0014 and FER-0019, whose mailed code adding a passkey must also need; FER-0016 follows once Stephen has used passkeys on production for a while. *A passkey beside codes:* FER-0016 drops out and D-410 changes before it goes to `main`. *Codes only:* both stories and D-410 drop out. FER-0015 and FER-0016 each still need a plan and a plan review.
- **FU-904** (where Polyphony uses 256-bit elliptic curves) is in FER-0011's commit and doesn't depend on that choice. It can come off alone.
- **REP-0016: three choices Stephen hasn't confirmed.** The Librarian runs on a Cloudflare model inside Repertoire, not as an agent with a Grant (D-412). Only public Lessons go into the index (D-411). Search words, Visitors' included, go to Workers AI (D-411). What Stephen did decide is to add search by meaning and then a Librarian that writes plainly.
- **REP-0016's PR 2** must settle one point from the last review: a Lesson that always errors, alone in its run, becomes words-only after five runs. The code review treats the rule and its test as required.
- **REP-0016 and REP-0006** both edit the REP epic page.
- **FUG-0010's PR to `main` must open with a question for Stephen:** should a published Post be listed on `/posts` and in the feeds unless it is turned off? Stephen said "They should be marked crawlable by default." about Pages. Using it for Posts is the plan's reading, and merging accepts it (D-438). #522's description has the wording.
- **FUG-0017** (keep a published Post off the lists) has a story but no plan. It must be on production before FUG-0010's PR 4 opens the routes, and FU-935 holds that gate. It changes the same Fugue code as OVT-0002's PRs 3 and 4, so one builder at a time. **FUG-0016** (answer a Post on its page) also has no plan yet.
- **ACC-0004** has two commits here: #520's, and one that names FUG-0010's PR 4, not its PR 5, as the PR that opens `/posts`.
- **FER-0014's plan is on `main`** (#545). Commits here that touch the FER epic page may show a small conflict beside its line. Keep `main`'s line.
- **FER-0017** builds on FER-0014's pages, and comes off before FER-0023 (#528), which uses the same consent page. Stephen picked its start on 2026-12-23: no answer selected. D-449 records it. No review has seen D-449's text, so the PR's review reads it.
- **FER-0018 was chosen by Stephen on 2026-12-23.** D-443 records it, with the accepted costs, and closes OQ-25 when the story's PR lands. No review has seen D-443's text, so that PR's review reads it. FER-0023's "Connect without private features" then takes a code too: its story and plan say so in a commit of their own, and whichever of the two lands second makes the change.
- **FER-0018** comes off after FER-0017 and FER-0011, whose FER-0015 it edits. If FER-0011 isn't on `main` by then, leave that line out.
- **FER-0018** gained `depends_on: FER-0019` here, in a commit of its own: both edit the same incident runbook. No review has seen that line.
- **FER-0015 (passkeys) waits for** the choice in FER-0011, FU-939, and FER-0018 being built. FER-0017 and FER-0018 no longer wait for a choice.
- **FU-939 comes before FER-0015.** A passkey is tied to the host it was made on, so whether sign-in steps get a host of their own must be decided before FER-0015 starts. Moving later means making every passkey again.
- **FER-0011's texts say "emailed link"** for what FER-0019 asks. That became a code sent by mail, never a link. Correct FER-0011's plan, FER-0015 and D-410 when they come off.
- **#509's five stories** share one commit and build in the order listed. Stephen merges CAD-0014's PR 5, REP-0015's PR 2 and OVT-0015's PRs 6 and 8. The page's design and one code for a whole list are already Stephen's choice.
- **What Stephen accepts by merging #509's plans:**
  - *D-426:* a taken-over Overture could show one list while a code confirms another.
  - *D-429:* a closed list of Tools that the Owner's own pages may use.
  - *D-435:* one code publishes a list of up to 50 Lessons (amends D-345).
  - *D-436:* the Owner's own pages live under `/your/` (adds to D-44).
  - *D-441:* with Overture taken over and one code captured, typing the mailed code gives an attacker a lasting way in. A bootstrap reset ends a stolen authenticator but not stolen backup codes, which end when a new set is made after it (amends D-374).
- **OVT-0015 changed after its review** (2026-12-23, at its author's request): production's live check holds no credential, so it can't see `repertoire.propose`. PR 8 checks that a caller with no sign-in still doesn't see the Tool, and isn't done until the Owner has reported a signed-in check. No review has seen this, so whoever takes OVT-0015 to `main` reads it. REP-0019 has the same line and no plan yet: its planner settles it.
- **ACC-0005's list of gaps is out of date.** FU-831 is done, so its row must go. FU-830 now says that VoiceOver can reach the answers by moving back from the question box, and only the Owner's repeat pass and a testkit check are left. Correct the plan's table and the page's words before the build.
- **New Source labels (D-450, REP-0020's plan, #594)** touch three stories. The lines were added on 2026-12-24 and no review has seen them:
  - **REP-0015** keeps the label's own box with the choice, in the list's digest and in what the code confirms. It now depends on REP-0020. Its six results have no place yet for a label that needs a box nobody ticked, so it gets a short plan review before its PR 1.
  - **OVT-0015** shows that box beside the publish buttons. The picked design doesn't have it. It goes into the plan review OVT-0015 already needs.
  - **REP-0004** has no plan and no row here, only one commit, `shelf(REP-0004)`: an agent is told only of labels it may already see, also in the refusal that gives a known spelling. It isn't part of #598. Whoever plans REP-0004 takes it.
- **New evidence sites (REP-0021, D-451)** touch the same stories. The plan is on `main` (#622, #640). The next sweep compares them with it and with the code of its PR 2b (#658, once merged), before REP-0015's plan review:
  - **REP-0015** and **OVT-0015**: one box for each new site, up to five, kept with the rest of the choice, each with the site's name and its kind (new, or not public yet). REP-0015's note 7 says how; no review has seen it. OVT-0015's plan doesn't have it yet.
  - **REP-0004**: #622 itself adds a cap of its own for agents' open Proposals. Its `propose` should treat a new site as the import does. The `shelf(REP-0004)` commit may show a small conflict with #622's lines. Keep both.
- **REP-0018 and CAD-0015** wait for #509's stories: once those are on `main`, REP-0018 gains REP-0015 in `depends_on`, and CAD-0015 gains FER-0013 and CAD-0014.
- **#509's commit** adds lines beside other shelved plans' lines in the CAD, FER, OVT and REP epic pages and in D-345. Coming off before those plans, it shows small conflicts there. Take only its own lines.
- **FER-0023 needs an answer from Stephen first.** Nothing starts ticked when an app connects. The picked board page (3A) showed a Motif's read ticked already. Whoever takes FER-0023 off asks Stephen about that difference.
- **What Stephen accepts by merging #528's plans.** D-414's six page picks are already Stephen's choice. The rest is proposed:
  - An email when a version asks for more, even for a Motif that waits 0 days (D-414).
  - After a Lockdown, every added Motif stays paused until a code starts it (D-417, D-419).
  - Someone with the Owner's inbox but no code can see the names of added Motifs (D-418).
  - D-419's listed risks, such as a bad version that isn't noticed in time, also when its email was lost or deleted.
  - Changes to D-10 and D-379 (D-418), and an exception to D-381 (D-415).
- **#528's five stories** share one commit, which comes off after KIT-0001's: it edits the KIT epic page, and CTR-0012 depends on KIT-0001. That dependency, D-406 in two `decisions:` lists and the KIT line were added here, at the author's request. In the CTR and FER epic pages, take only its own lines.
- **Production doesn't serve the plug-in pages** until hosting meets FU-916.
- **Overture's catch-all route is on `main`** (#548, D-425), so a missing route row no longer keeps a page off production: Overture itself must, by config. The page stories were read against it on 2026-12-23:
  - **OVT-0004 needs a fix before its PR 3.** `CONNECT_PAGE` only hides the links, so PR 3 would open `/connect` on production before PR 5 releases it. The page must answer 404 there until PR 5. PRs 1 and 2 aren't touched by this.
  - **OVT-0015 needs a fix before its PR 1.** Its pages are "not routed yet" until PR 6, and nothing else closes them, so PR 1 would open `/your/` on staging and production, before FER-0019 is live. They must answer 404 by config until PR 6.
  - Each of these two fixes changes how a plan keeps something closed, so it gets a fresh plan review.
  - **OVT-0002, FUG-0010, ACC-0005 and ACC-0004 hold.** OVT-0002 and ACC-0005 add their rows in the same PR as the pages, and FUG-0010's `POSTS_LIVE` already answers 404 in the router.
- **Every plan here has its `prs:` line** (#542), in a commit of its own for each story. Once a plan is on `main`, only a new plan review may change the list. FER-0011 is a study with one PR.
