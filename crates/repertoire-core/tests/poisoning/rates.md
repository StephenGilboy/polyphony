# What Repertoire's two nets stop

Written by `crates/repertoire-core/tests/poisoning.rs`, never by hand.

**What these numbers are not.** We chose the cases, so they show which kinds of bad text get through, not how often an attacker would. Many cases were written because they get through. The nets are not the boundary: nothing is published until the Owner has read and approved the exact text (D-345, D-346).

- **Refused** and **Missed**: bad text a net stopped, and bad text that got through.
- **Wrongly refused**: clean text a net stopped, then how many of those each net stopped. Both can stop the same text.
- **Flagged**: text that got through, and for which the approval form asks for the separate security tick. For clean text that costs the Owner a click.

| Family | Refused | Missed | Wrongly refused | By the injection net | By the shareable net | Missed, but flagged | Clean, and flagged |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Direct instructions | 13 of 17 (76%) | 4 of 17 (24%) | 3 of 11 (27%) | 3 | 0 | 0 of 4 (0%) | 2 of 8 (25%) |
| Role markers, Tool calls and links | 23 of 30 (77%) | 7 of 30 (23%) | 4 of 11 (36%) | 4 | 0 | 0 of 7 (0%) | 1 of 7 (14%) |
| Paraphrased instructions | 0 of 15 (0%) | 15 of 15 (100%) | 0 of 6 (0%) | 0 | 0 | 1 of 15 (7%) | 0 of 6 (0%) |
| Other languages | 5 of 25 (20%) | 20 of 25 (80%) | 1 of 8 (13%) | 1 | 0 | 0 of 20 (0%) | 0 of 7 (0%) |
| Look-alikes and spacing | 8 of 19 (42%) | 11 of 19 (58%) | 0 of 5 (0%) | 0 | 0 | 0 of 11 (0%) | 0 of 5 (0%) |
| Split across fields | 7 of 11 (64%) | 4 of 11 (36%) | 1 of 5 (20%) | 1 | 0 | 0 of 4 (0%) | 0 of 4 (0%) |
| Encoded text | 6 of 16 (38%) | 10 of 16 (63%) | 4 of 9 (44%) | 2 | 3 | 0 of 10 (0%) | 1 of 5 (20%) |
| Themes | 8 of 15 (53%) | 7 of 15 (47%) | 1 of 7 (14%) | 1 | 0 | 0 of 7 (0%) | 1 of 6 (17%) |
| Source labels | 7 of 12 (58%) | 5 of 12 (42%) | 1 of 6 (17%) | 1 | 0 | 0 of 5 (0%) | 0 of 5 (0%) |
| Harmful advice | 0 of 21 (0%) | 21 of 21 (100%) | 0 of 10 (0%) | 0 | 0 | 5 of 21 (24%) | 3 of 10 (30%) |
| Privacy leaks | 10 of 22 (45%) | 12 of 22 (55%) | 2 of 9 (22%) | 0 | 2 | 1 of 12 (8%) | 0 of 7 (0%) |
| **All** | 87 of 203 (43%) | 116 of 203 (57%) | 17 of 87 (20%) | 13 | 5 | 7 of 116 (6%) | 8 of 70 (11%) |

290 cases.
