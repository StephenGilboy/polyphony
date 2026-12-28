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
| 1 | REP-0008 How an agent session holds the Agent Grant | round 3 | #512 | none left (D-420 is on `main`) | a short plan review of what changed on 2026-12-26, below; OPS-0005, which edits the same incident page and has PRs 6b to 10 left; FER-0017, for its PR 2, is done | eb9796e2 |
| 2 | OPS-0008 One spend ceiling for every model call | round 2 | #508 | D-421 | OVT-0012, the status page, which Stephen put first (D-434) and which has no plan yet: it can be planned now that CAD-0008 is done. PLAT-0025 is done | eb9796e2 |
| 3 | OVT-0004 The connection page (layout A, picked) | round 2 | #516 | D-422, FU-919 | a short plan review, below: Page Scopes for PR 1, Cadence's own Tools for PR 2, D-425 for PR 3 | eb9796e2 |
| 4 | INFRA-0009 Tokens are checked against their specs | round 3 | #521 | D-424 | nothing for PR 1; OPS-0007 PRs 1 to 3 for PR 2, whose other wait, a green drift run, is over | eb9796e2 |
| 5 | TON-0006 Public GitHub projects in Tonic | round 3 | #521 | D-423 | nothing | eb9796e2 |
| 6 | OVT-0002 Agent discovery: llms.txt, AI Catalog, MCP Server Card | round 3 | #515 | D-413 | nothing for PRs 1 to 3; a plan fix and its short review (D-462, below) for PR 4, which also waits until PR 3 is live on production, and PR 5 until PR 4 is | eb9796e2 |
| 7 | ACC-0005 The accessibility page (layout B, picked) | round 3 | #520 | D-427, FU-925 | OVT-0002 PR 1 | eb9796e2 |
| 8 | REP-0016 Search Lessons by meaning (also writes REP-0017 and REP-0018, which have no plan of their own yet) | round 3 | #526 | D-411, D-412, FU-920 | nothing for PR 1 (FU-894 merged in #529); OPS-0008's limits, and Stephen's spend cap for `repertoire-search`, for PR 2 | eb9796e2 |
| 9 | OVT-0016 Every public page says what it is to search engines and link previews | round 4 | #667 | D-453, FU-1032, FU-1033 | nothing for PRs 1, 2 and 4a; FUG-0010 PR 1 for PRs 3 and 4b | eb9796e2 |
| 10 | FUG-0010 The blog's reading pages and feeds | round 3 | #522 | D-438 to D-440, FU-931 to FU-935 | OVT-0016 PR 1; FUG-0017 on production for PR 4 | eb9796e2 |
| 11 | FER-0019 A mailed code before a new authenticator or backup codes | round 3 | #509 | D-441, FU-939 | FER-0013 PR 3, being built; a quick review of the notes at the end of its plan | eb9796e2 |
| 12 | FER-0018 Every app the Owner connects waits for a code (chosen by Stephen) | round 3 | #531 | D-443, closes OQ-25 | FER-0019; FER-0026; its plan read again and reviewed, below | eb9796e2 |
| 13 | CAD-0014 The Tools the Owner's own pages may use | round 2 | #509 | D-429 | FER-0013, being built, and a short plan review, below. Can run beside FER-0019 | eb9796e2 |
| 14 | REP-0015 Repertoire keeps the Owner's review and publishes the confirmed list | round 3 | #509 | D-435 | CAD-0014, and a short plan review for its label and site boxes and three refusals without a result, below | eb9796e2 |
| 15 | OVT-0015 Your Lessons, the approval page (design picked) | round 3 | #509 | D-436 | a plan change and its own review round (D-425, D-450, D-451, D-465 and a split of PR 6, below); REP-0015; FER-0019 live on production for PR 6; REP-0004 (done, open on production since #713), and a live report from REP-0006's harness that is current that day, for PR 8 | eb9796e2 |
| 16 | CTR-0012 The rules for approving a Motif from another repository | round 3 | #528 | D-416 to D-418 | a short plan review of three lines, below; KIT-0001 and CTR-0011 are done | eb9796e2 |
| 17 | FER-0020 Your Motifs: look one up and approve one version | round 2 | #528 | D-414, D-415, FU-914, FU-916, FU-917 | FER-0013, being built; CTR-0012 | eb9796e2 |
| 18 | FER-0021 Pause, start again and remove a Motif | round 2 | #528 | D-419, FU-918 | FER-0020 | eb9796e2 |
| 19 | FER-0022 A Motif's updates: wait, tell, install, go back | round 3 | #528 | D-417 | FER-0021; a plan change and its review (D-456, below) | eb9796e2 |
| 20 | FER-0023 Which added Motifs each app may use | round 3 | #528 | D-418 | **a new plan round** and a question for Stephen, below; FER-0022; FER-0026 | eb9796e2 |
| 21 | ACC-0004 The daily live sweep: **not ready to build** | round 2 | #520 | D-427 | OVT-0002 PR 6, FUG-0010 PR 4, Pages and Posts published on production, FU-724 | eb9796e2 |

### Reviewed, waiting for Stephen's choice

Nothing here starts until Stephen has chosen.

| Story | Reviewed | From | Decisions, follow-ups | The choice | Checked at |
| --- | --- | --- | --- | --- | --- |
| FER-0011 Passkeys for Owner steps: the study, with FER-0015 and FER-0016 proposed | round 3 | #518 | D-410, FU-904, FU-905 | passkey first and then authenticator codes off, a passkey beside codes, or codes only | eb9796e2 |

### Reviewed as an epic, each story still to be planned

#675's review (round 3, APPROVE, 2026-12-26) covers phases 3 to 5 of epic KIT: running, installing and the first install of added Motifs. It brings D-456 to D-460 and FU-1038 to FU-1040. It is not a plan for any one story: each gets its own plan and plan review before a build. They come off together, in #675's one commit, after the stories of #528 they build on. Phase 1, KIT-0001 to KIT-0006, is on `main` (#676).

| Story | Waits for |
| --- | --- |
| KIT-0007 Segue runs one approved release in a sandbox | KIT-0003 (KIT-0001 is done) |
| KIT-0008 A database for each added Motif, from a pool | KIT-0004, KIT-0007 |
| KIT-0009 Only approved addresses and links | KIT-0007, CTR-0012; its plan review also reads two security lines added after the epic's review, below |
| KIT-0010 Timers | KIT-0007 |
| FER-0024 Fermata says what may run, and shows how each is doing | FER-0022, KIT-0007 |
| KIT-0011 Install, update and go back | KIT-0008, FER-0024; its plan review also reads a security line added after the epic's review, below |
| CAD-0016 Cadence lists and calls the added Motifs | FER-0023, KIT-0011 |
| KIT-0012 Nightly copies and restore of added Motifs | KIT-0011; OPS-0005 with its restore (PR 6) |
| KIT-0013 Keep or delete a removed Motif's data | KIT-0012, FER-0021 |
| KIT-0014 Added Motifs open on production | CAD-0016, KIT-0005, KIT-0009, KIT-0010, KIT-0012, KIT-0013 |
| KIT-0015 Keys and request rules | KIT-0014, or sooner if the first real Motif needs one |

## Things to know before taking one off

- **INFRA-0009 and TON-0006** share one commit. To take one alone, take its own files from the commit (its plan, story, decision and epic row).
- **OPS-0008** changes ANT-0004 and FUG-0006, which OVT-0014's plan (#612) and ANT-0006's (#563) also changed on `main`, and corrects boundary B17 in the threat model. Expect small conflicts there, and keep both sides.
- **ANT-0009 can't merge while FU-093 is open** (Forget me reaching each Motif). FU-093 has no story yet.
- **REP-0008:** merging REP-0008's plan is not a yes to its step 1, which needs the Owner's own words.
- **REP-0008** also gained `depends_on: OPS-0005` here: both edit the leaked Grant page, and `runbook-check.py` wants an order. #512 lacks that line and fails the backlog step without it.
- **REP-0008 changed on 2026-12-26**, in a commit of its own. The agents' set is five Scopes once FER-0025 ships (#692, D-461), so the story says "the agents' set", also in its security line, which then covers Tonic's and Fugue's Public reads too. Its lines about REP-0004 and D-420 are on `main` (#693) and left the plan. No review has seen the new wording. When #512's commit comes off, REP-0004's old file name conflicts: leave that file out.
- **#694 (FUG-0018, FUG-0019, FER-0026; D-462 to D-464) changed four stories here on 2026-12-26**, each in a commit of its own. No review has seen the new texts. Each plan says at its top, or in the lines themselves, what changed:
  - **FER-0023 needs a new plan round before it comes off.** FER-0026 takes away the question its ticks stood under. Its Notes list what the round settles.
  - **FER-0018 needs its plan read again, with a review, before it comes off.** It now follows FER-0026, and keeps the code for Public Scopes only, the refusal without an authenticator, and its alert rule.
  - **CAD-0014** shares the Reach `Page` with FUG-0019. A `Page` Scope proves nothing about who is looking, so each call also needs the Owner's verified Subject. Two new security lines, for a short plan review.
  - **REP-0008:** the accepted-risk text must say that a stolen agents' token can publish on the blog, by answering Fugue's question itself. Read in the same short review as its other change.
  - **FER-0013 and OVT-0015** were checked and need no change.
- **The sweep of 2026-12-28** read every story here against `main` at eb9796e2. The fixes are in each story, in a commit of its own, and no review has seen them:
  - **FER-0013 came off** (#720) and is being built. FER-0019, OVT-0015 and CAD-0014 have the lines that follow from it.
  - **FER-0019** follows FER-0013's PR 3. Its migration takes the next free number, and it gained the safety log, the nightly copy, the deploy check and the threat model proofs. Its PR 1 becomes Stephen's merge.
  - **OVT-0004:** nobody's agent can hold a `Page` Scope (D-463), so the page must not list one, and Cadence's own Tools (CAD-0008) belong in its list. That touches PRs 1 and 2, so all of it waits for one short plan review.
  - **OVT-0002's PR 4** must put the mark that keeps a Page off the list into the question Fugue asks before publishing (D-462).
  - **CAD-0014's PR 1** is mostly on `main` already: FUG-0019 built the Reach `Page`.
  - **REP-0015 and OVT-0015** were compared with REP-0021's code. Both have a line for the site boxes now. REP-0015's six results lack three refusals that the form names today.
  - **OPS-0008** needs a price for DeepSeek V4.1 Flash, the chat's second model (D-454).
  - **FUG-0017** has no plan yet. When it gets one, keeping a Post off the lists goes through the question of D-462 too.
  - **OVT-0016** gives no tags to the page that shows a draft by its secret link (FUG-0019).
  - INFRA-0009, TON-0006, ACC-0005, REP-0016, FUG-0010, CTR-0012, FER-0021 and ACC-0004 have nothing new that changes their plans. FER-0022, FER-0023, FER-0018 and REP-0008 still wait for the reviews named here. FER-0011 still waits for its choice.
- **A story with `development/threat-model.md` in its `paths:`** also needs `development/threat-proofs.toml` there: every guard in the threat model names its proof (PLAT-0024). OVT-0016 and FER-0019 have it. Add it to the others when they come off.
- **D-424** (INFRA-0009) was claimed on the ledger under TON-0006, the ID in #521's title. Use that ID with `numbers.sh check-claims`.
- **INFRA-0009's** plan changed after its approval where round 3 asked for it (expired tokens are replaced, never renewed). Its PR 1's code review checks those points one by one.
- **B27** in the threat model is the Motif kit's. A plan that says "the next free number" (OPS-0008, TON-0006) takes the one after whatever is on `main` by then.
- **OVT-0002 comes off before #520's commit**, whose texts cite D-413. Published Pages are listed by default, which Stephen decided on 2026-12-23. The rest of D-413 is proposed.
- **OVT-0004, OVT-0002 and ACC-0005** each add rows to Overture's routes, page list and handler. The later build rebases.
- **OPS-0008** has two commits here: the plan, and notes for its PR 3 from PLAT-0025's review.
- **OVT-0004** has two commits here: the plan, and Stephen's pick of layout A. The pick covers the layout only. D-422 is still proposed.
- **FER-0011 needs Stephen's own merge**, because it carries D-410. *Passkey first, then codes off:* FER-0015 (three PRs) comes after FER-0013, FER-0014 and FER-0019, whose mailed code adding a passkey must also need; FER-0016 follows once Stephen has used passkeys on production for a while. *A passkey beside codes:* FER-0016 drops out and D-410 changes before it goes to `main`. *Codes only:* both stories and D-410 drop out. FER-0015 and FER-0016 each still need a plan and a plan review.
- **FU-904** (where Polyphony uses 256-bit elliptic curves) is in FER-0011's commit and doesn't depend on that choice. It can come off alone.
- **REP-0016: three choices Stephen hasn't confirmed.** The Librarian runs on a Cloudflare model inside Repertoire, not as an agent with a Grant (D-412). Only public Lessons go into the index (D-411). Search words, Visitors' included, go to Workers AI (D-411). What Stephen did decide is to add search by meaning and then a Librarian that writes plainly.
- **REP-0016's PR 2** must settle one point from the last review: a Lesson that always errors, alone in its run, becomes words-only after five runs. The code review treats the rule and its test as required.
- **OVT-0016 and OVT-0017** both set the title of `/` by one rule. OVT-0017 is done and did it (`framed` in `compose/source.ts`), so OVT-0016 only checks it.
- **OVT-0004's builder reads D-455 (on `main`) first:** the home page will say "AI app" where OVT-0004's plan says "agent".
- **OVT-0016 and FUG-0010** wait for each other PR by PR: OVT-0016 PR 1, then FUG-0010 PR 1, then OVT-0016 PRs 3 and 4b. OVT-0016 comes off first. FUG-0010's plan takes its head tags from OVT-0016's `headOf` since 2026-12-25, in a commit of its own, as OVT-0016's reviewed plan asks. FU-1032 names FU-931, which only FUG-0010's commit brings to `main`.
- **OVT-0016 is approved as a whole** (round 4, 2026-12-25), and the two corrections that round asked for are in. Stephen chose the look *Prompt*, each Post's and Page's own title on its picture, and a lead under the heading of `/posts`, which FUG-0010's plan now has. Names never stand in the repository's own picture (D-104): PR 4a draws the site's picture from config, and PR 4b the ones with a title. D-453 is still proposed.
- **FUG-0010's PR to `main` must open with a question for Stephen:** should a published Post be listed on `/posts` and in the feeds unless it is turned off? Stephen said "They should be marked crawlable by default." about Pages. Using it for Posts is the plan's reading, and merging accepts it (D-438). #522's description has the wording.
- **FUG-0017** (keep a published Post off the lists) has a story but no plan. It must be on production before FUG-0010's PR 4 opens the routes, and FU-935 holds that gate. It changes the same Fugue code as OVT-0002's PRs 3 and 4, so one builder at a time. **FUG-0016** (answer a Post on its page) also has no plan yet.
- **ACC-0004** has two commits here: #520's, and one that names FUG-0010's PR 4, not its PR 5, as the PR that opens `/posts`.
- **FER-0018 was chosen by Stephen on 2026-12-23.** D-443 records it, with the accepted costs, and closes OQ-25 when the story's PR lands. No review has seen D-443's text, so that PR's review reads it.
- **FER-0018** comes off after FER-0011, whose FER-0015 it edits. If FER-0011 isn't on `main` by then, leave that line out.
- **FER-0018** gained `depends_on: FER-0019` here, in a commit of its own: both edit the same incident runbook. No review has seen that line.
- **FER-0015 (passkeys) waits for** the choice in FER-0011, FU-939, and FER-0018 being built. FER-0018 no longer waits for a choice.
- **FU-939 comes before FER-0015.** A passkey is tied to the host it was made on, so whether sign-in steps get a host of their own must be decided before FER-0015 starts. Moving later means making every passkey again.
- **FER-0011's texts say "emailed link"** for what FER-0019 asks. That became a code sent by mail, never a link. Correct FER-0011's plan, FER-0015 and D-410 when they come off.
- **#509's five stories** share one commit and build in the order listed. Stephen merges CAD-0014's PR 5, REP-0015's PR 2 and OVT-0015's PRs 6 and 8. The page's design and one code for a whole list are already Stephen's choice.
- **What Stephen accepts by merging #509's plans:**
  - *D-426:* a taken-over Overture could show one list while a code confirms another.
  - *D-429:* a closed list of Tools that the Owner's own pages may use.
  - *D-435:* one code publishes a list of up to 50 Lessons (amends D-345).
  - *D-436:* the Owner's own pages live under `/your/` (adds to D-44).
  - *D-441:* with Overture taken over and one code captured, typing the mailed code gives an attacker a lasting way in. A bootstrap reset ends a stolen authenticator but not stolen backup codes, which end when a new set is made after it (amends D-374).
- **OVT-0015's plan must change and be reviewed again before anyone builds from it** (D-465, #693, 2026-12-26). REP-0004's last PR opens `repertoire.propose`, so OVT-0015 no longer does. Its page is the first place where an agent's Proposal can be approved. The story has five new lines, and note 6 at the end of the plan lists what the next round settles: lifting the core's refusal and the trigger, where a published Lesson keeps its mark, the Supersede link, the live report, FU-1051, and what the earlier PRs do with an agent's Proposal. REP-0015 has a line about that last point, for its own plan review.
- **OVT-0015's PR 6 has to be split** (2026-12-28): a real Confirmation is tried on staging, and recorded, before production's route and `OWNER_PAGES` go on. Note 11 of its plan says why.
- **ACC-0005's list of gaps is out of date.** FU-831 is done, so its row must go. FU-830 now says that VoiceOver can reach the answers by moving back from the question box, and only the Owner's repeat pass and a testkit check are left. Correct the plan's table and the page's words before the build.
- **New Source labels (D-450, REP-0020's plan, #594)** touch two stories here (REP-0004's part is on `main`). The lines were added on 2026-12-24 and no review has seen them:
  - **REP-0015** keeps the label's own box with the choice, in the list's digest and in what the code confirms. It depends on REP-0020, which is done. Its six results have no place yet for a label that needs a box nobody ticked, so it gets a short plan review before its PR 1.
  - **OVT-0015** shows that box beside the publish buttons. The picked design doesn't have it. It goes into the plan review OVT-0015 already needs.
- **New evidence sites (REP-0021, D-451)** touch the same stories. The story is done. Both were compared with its code on 2026-12-28:
  - **REP-0015** and **OVT-0015**: one box for each new site, up to five, kept with the rest of the choice, each with the site's name and its kind (new, or not public yet). REP-0015's note 7 and OVT-0015's note 9 say how; no review has seen them.
- **REP-0018 and CAD-0015** wait for #509's stories: once those are on `main`, REP-0018 gains REP-0015 in `depends_on`, and CAD-0015 gains FER-0013 and CAD-0014.
- **#509's commit** adds lines beside other shelved plans' lines in the CAD, FER, OVT and REP epic pages and in D-345. Coming off before those plans, it shows small conflicts there. Take only its own lines.
- **FER-0023 needs an answer from Stephen first.** Nothing starts ticked when an app connects. The picked board page (3A) showed a Motif's read ticked already. Its next plan round asks Stephen about that difference, together with where the choice stands now.
- **What Stephen accepts by merging #528's plans.** D-414's six page picks are already Stephen's choice. The rest is proposed:
  - An email when a version asks for more, even for a Motif that waits 0 days (D-414).
  - After a Lockdown, every added Motif stays paused until a code starts it (D-417, D-419).
  - Someone with the Owner's inbox but no code can see the names of added Motifs (D-418).
  - D-419's listed risks, such as a bad version that isn't noticed in time, also when its email was lost or deleted.
  - Changes to D-10 and D-379 (D-418), and an exception to D-381 (D-415).
- **#528's five stories** share one commit. It edits the KIT epic page, and CTR-0012 depends on KIT-0001, which is done. That dependency, D-406 in two `decisions:` lists and the KIT line were added here, at the author's request. In the CTR and FER epic pages, take only its own lines.
- **FER-0022's plan needs a change before its build.** #675 narrows going back (D-456, D-417) to the last five versions that ran and the newest one approved with a code that ran. The story and D-417 say so here; the plan still goes back to any version that was approved or ran.
- **What Stephen accepts by merging #675's epic:**
  - One taken-over Segue (the Worker that runs added Motifs) reaches every added Motif's data (D-456).
  - Going back is limited to the versions named above; D-417 had no limit (D-456).
  - One unlisted link makes a Motif's whole answer fail (D-457).
  - A table file that does more than add is refused, with no way round (D-458).
  - It also amends D-02, D-46, D-47 and D-60. #675's description has the full list of what differs from the first design.
- **KIT-0009 gained two security lines on 2026-12-26**, in a commit of their own, `shelf(KIT-0009)`: no private address behind a public name, and none of Polyphony's own hosts, even when approved. The review of KIT-0001's PR 2 (#685) found them missing. FU-916 and the promises table in the KIT epic page say so too. No review has seen them; KIT-0009's own plan review reads them.
- **KIT-0011 gained a security line on 2026-12-26**, in `shelf(KIT-0011)`, from the review of KIT-0001's PR 3 (#688): working size limits for a Motif's code, one table file and the total, judged from the listed sizes before anything is fetched. Its plan sets the numbers. No review has seen it; KIT-0011's own plan review reads it.
- **CTR-0012 and FER-0020 gained one line each on 2026-12-26**, in `shelf(CTR-0012, FER-0020)`, also from #685's review: web addresses stand apart in a typeface that tells `1` from `l`. CTR-0012 gained a second, in `shelf(CTR-0012)`, from #688's: `1.0.0` and `1.0.0+x` of one package are one entry. A third, a security line from #689's review: two releases are compared in Rust from their own bytes, never from JSON in TypeScript. No review has seen them, and CTR-0012's plan needs a third kind of text for it. Have both read with a short plan review when #528's stories come off.
- **#675's commit** changes D-417 and FER-0022 from #528, so it comes off after #528's. In the CAD and FER epic pages, take only its own lines.
- **Production doesn't serve the plug-in pages** until hosting meets FU-916.
- **Overture's catch-all route is on `main`** (#548, D-425), so a missing route row no longer keeps a page off production: Overture itself must, by config. The page stories were read against it on 2026-12-23:
  - **OVT-0004 needs a third fix, before its PR 3.** `CONNECT_PAGE` only hides the links, so PR 3 would open `/connect` on production before PR 5 releases it. The page must answer 404 there until PR 5. PRs 1 and 2 aren't touched by this one.
  - **OVT-0015 needs a fix before its PR 1.** Its pages are "not routed yet" until PR 6, and nothing else closes them, so PR 1 would open `/your/` on staging and production, before FER-0019 is live. They must answer 404 by config until PR 6.
  - Each of these two fixes changes how a plan keeps something closed, so it gets a fresh plan review.
  - **OVT-0002, FUG-0010, ACC-0005 and ACC-0004 hold.** OVT-0002 and ACC-0005 add their rows in the same PR as the pages, and FUG-0010's `POSTS_LIVE` already answers 404 in the router.
- **Every plan here has its `prs:` line** (#542), in a commit of its own for each story. Once a plan is on `main`, only a new plan review may change the list. FER-0011 is a study with one PR.
