# The planning shelf

Reviewed stories that are ready to build and wait for their turn. This branch is not merged as a whole and has no PR. `main` has no copy of this page.

## How it works

1. **On.** A plan joins when its last plan review is APPROVE and its author has pushed the story update. Its PR becomes one commit here, `shelf(<ID>): reviewed plan from #<n> at <sha>`. `readiness.md` is never part of that commit: it is regenerated. Clashing story numbers, and plans that contradict each other or touch the same story, are settled before the plan joins. Then its PR is closed with a link here.
2. **Off.** When a builder is free, the plan is read against `main` as it is that day: what merged since *Checked at*, and every decision and dependency it names. The story's commit is cherry-picked onto a branch from `main`, `backlog-lint.py --write` is run, and a small PR says what the Owner accepts by merging. The Owner merges it, and the build starts from `main`.
   - Nothing it relies on changed: the review stands.
   - Something it relies on changed: the plan is fixed and gets a fresh plan review before that PR.
3. **Sweep.** Weekly, and after a big change on `main`: merge `main` in, compare each plan with what merged since its *Checked at*, and mark it current, fix, re-review or drop. A dropped plan is the Owner's call.

A decision here is a proposal. It counts for nothing until its PR is on `main`. A build never starts from this branch, and no plan here may be used as if it were agreed.

## On the shelf

In the order they should come off. *Checked at* is the `main` commit the plan was last compared with.

| # | Story | Reviewed | From | Decisions, follow-ups | Waits for | Checked at |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | CTR-0011 Signed claims are for one call | round 2 | #503 | D-409, FU-899 | nothing; #503 goes to `main` itself | 5302f9dd |
| 2 | OPS-0008 One spend ceiling for every model call | round 2 | #508 | D-421 | PLAT-0025 PR 2, for its PR 3 only | 5302f9dd |
| 3 | REP-0008 How an agent session holds the Agent Grant | round 3 | #512 | D-420 | OPS-0005, which edits the same incident page; its PR 2 also waits for a Fermata story | 5302f9dd |
| 4 | OVT-0004 The connection page | round 2 | #516 | D-422, FU-919 | nothing for PRs 1 and 2; OVT-0011 PR 5 for PR 3 | 5302f9dd |
| 5 | INFRA-0009 Tokens are checked against their specs | round 3 | #521 | D-424 | OPS-0005 PR 5 for PR 1; a green drift run and OPS-0007 PRs 1 to 3 for PR 2 | 5302f9dd |
| 6 | OVT-0014 The chat's attack and fair-question evals | round 3 | #504 | none | nothing | 5302f9dd |
| 7 | PLAT-0024 Each trust boundary names its proof | round 2 | #504 | none | PLAT-0023 PR 2 (#500) | 5302f9dd |
| 8 | TON-0006 Public GitHub projects in Tonic | round 3 | #521 | D-423 | nothing | 5302f9dd |

## Things to know before taking one off

- **INFRA-0009 and TON-0006** share one commit, and so do **OVT-0014 and PLAT-0024** with the notes on FU-839 to FU-843. To take one alone, take its own files from the commit (its plan, story, decision and epic row).
- **OPS-0008 and #504** both change ANT-0004 and FUG-0006. The shelf holds both changes; whichever comes off second will show a small conflict there. Keep both.
- **OVT-0014 and OPS-0008** both correct boundary B17 in the threat model, and **PLAT-0024** edits the same file. The later build adapts.
- **REP-0008** calls the Fermata story it needs FER-0017. #528 uses that number for something else, and its FER-0018 changes the same consent page. Settle both before #528 joins. Merging REP-0008's plan is not a yes to its step 1, which needs the Owner's own words.
- **REP-0008** also gained `depends_on: OPS-0005` here: both edit the leaked Grant page, and `runbook-check.py` wants an order. #512 lacks that line and fails the backlog step without it.
- **D-424** (INFRA-0009) was claimed on the ledger under TON-0006, the ID in #521's title. Use that ID with `numbers.sh check-claims`.
- **INFRA-0009's** plan changed after its approval where round 3 asked for it (expired tokens are replaced, never renewed). Its PR 1's code review checks those points one by one.
