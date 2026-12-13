---
group: "2026-12-13 Decision and follow-up numbers (PLAT-0011)"
---

### D-341 One file per decision and per follow-up, numbered from a ledger when the file is written [PROPOSED 2026-12-13; written by PLAT-0011 PR 2; replaces hand-reserved number blocks]
- **Files.** Each decision is `requirements/decisions/D-<nnnn>-<slug>.md`; each follow-up is `development/backlog/followups/FU-<nnnn>-<slug>.md`. `decisions.md` and `followups.md` keep only their preambles. No index is committed; `development/scripts/numbers.sh index` prints one.
- **Numbers.** A number is claimed when its file is written, with `numbers.sh claim D|FU --for <ID>`, from the one open `number ledger` issue by the Owner's login (under D-172 every agent writes as that login). The earliest claim of a number after the latest `floor` comment wins it; an edited comment counts for nothing. Numbers are never renumbered at merge.
- **Merge.** The merge script refuses a PR whose new numbers were not claimed for the ID in its title, or that repeats a number on `main` (PLAT-0011 PR 3).
- **Blocks.** Threads no longer reserve blocks of numbers; the cutover floor `D-340 FU-700` sits above every block reserved before it.
*Why:* since Dec 10 a third of merged PRs resolved a conflict in `decisions.md` or `followups.md`, and four renumbered a clashing number. Separate files don't conflict, and a ledger claim gives the final number on the first commit, so nothing is rewritten after review.
*Alternatives:* numbering at merge (the merge would push to every other PR's branch and re-run CI); a committed index (the same hotspot again); hand-reserved blocks (what clashed).
