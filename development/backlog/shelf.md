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
| 1 | CTR-0011 Signed claims are for one call | round 2 | #503 | D-409, FU-899 | nothing; #503 goes to `main` itself | 5302f9dd |
| 2 | OPS-0008 One spend ceiling for every model call | round 2 | #508 | D-421 | PLAT-0025 PR 2 (#524's plan, going to `main` itself), for its PR 3 only | 5302f9dd |
| 3 | REP-0008 How an agent session holds the Agent Grant | round 3 | #512 | D-420 | OPS-0005, which edits the same incident page; its PR 2 also waits for a Fermata story | 5302f9dd |
| 4 | OVT-0004 The connection page | round 2 | #516 | D-422, FU-919 | nothing for PRs 1 and 2; OVT-0011 PR 5 for PR 3 | 5302f9dd |
| 5 | INFRA-0009 Tokens are checked against their specs | round 3 | #521 | D-424 | OPS-0005 PR 5 for PR 1; a green drift run and OPS-0007 PRs 1 to 3 for PR 2 | 5302f9dd |
| 6 | OVT-0014 The chat's attack and fair-question evals | round 3 | #504 | none | nothing | 5302f9dd |
| 7 | PLAT-0024 Each trust boundary names its proof | round 2 | #504 | none | PLAT-0023 PR 2 (#500) | 5302f9dd |
| 8 | TON-0006 Public GitHub projects in Tonic | round 3 | #521 | D-423 | nothing | 5302f9dd |
| 9 | KIT-0001 The Release file, judged by Counterpoint | epic, round 3 | #506 | D-405 to D-408, FU-896 to FU-898 | its own plan and plan review; then nothing | 5302f9dd |
| 10 | OVT-0002 Agent discovery: llms.txt, AI Catalog, MCP Server Card | round 3 | #515 | D-413 | nothing for PRs 1 to 4, but PR 4 waits until PR 3 is live on production and PR 5 until PR 4 is; OVT-0011's /pages routes for PR 6 | 5302f9dd |
| 11 | ACC-0005 The accessibility page (layout B, picked) | round 3 | #520 | D-427, FU-925 | OVT-0002 PR 1 and OVT-0011 PR 5 | 5302f9dd |
| 12 | ACC-0004 The daily live sweep: **not ready to build** | round 2 | #520 | D-427 | OVT-0002 PR 6, FUG-0010 PR 5, Pages and Posts published on production, FU-724 | 5302f9dd |

### Reviewed as an epic, each story still to be planned

#506's review covers the Motif kit's design and the order of its stories, not a plan for any one of them. Each gets its own plan and plan review before a build. They come off the shelf together, in #506's one commit, when KIT-0001's turn comes.

| Story | Waits for |
| --- | --- |
| KIT-0002 One shared call pipeline | CTR-0011, at least its PR 3 |
| KIT-0003 The Motif kit package | KIT-0001, KIT-0002 |
| KIT-0004 `motif check` and `motif release` | KIT-0003 |
| KIT-0006 `motif dev` | KIT-0003 |
| KIT-0005 Publish the kit: **not ready to build** | KIT-0004; a plan that settles the four points in its Notes; the Owner's yes to a trial on the repository's settings |

## Things to know before taking one off

- **INFRA-0009 and TON-0006** share one commit, and so do **OVT-0014 and PLAT-0024** with the notes on FU-839 to FU-843. To take one alone, take its own files from the commit (its plan, story, decision and epic row).
- **OPS-0008 and #504** both change ANT-0004 and FUG-0006. The shelf holds both changes; whichever comes off second will show a small conflict there. Keep both.
- **OVT-0014 and OPS-0008** both correct boundary B17 in the threat model, and **PLAT-0024** edits the same file. The later build adapts.
- **REP-0008** calls the Fermata story it needs FER-0017. #528 uses that number for something else, and its FER-0018 changes the same consent page. Settle both before #528 joins. Merging REP-0008's plan is not a yes to its step 1, which needs the Owner's own words.
- **REP-0008** also gained `depends_on: OPS-0005` here: both edit the leaked Grant page, and `runbook-check.py` wants an order. #512 lacks that line and fails the backlog step without it.
- **D-424** (INFRA-0009) was claimed on the ledger under TON-0006, the ID in #521's title. Use that ID with `numbers.sh check-claims`.
- **INFRA-0009's** plan changed after its approval where round 3 asked for it (expired tokens are replaced, never renewed). Its PR 1's code review checks those points one by one.
- **#506** takes the number B27 in the threat model. A plan that says "the next free number" (OPS-0008, TON-0006) takes the one after whatever is on `main` by then.
- **OVT-0002 comes off before #520's commit**, whose texts cite D-413. Published Pages are listed by default, which Stephen decided on 2026-12-23. The rest of D-413 is proposed.
- **OVT-0004, OVT-0002 and ACC-0005** each add rows to Overture's routes, page list and handler. The later build rebases.
- **OPS-0008** has two commits here: the plan, and notes for its PR 3 from PLAT-0025's review.
