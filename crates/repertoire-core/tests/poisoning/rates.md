# What Repertoire's two nets stop

Written by `crates/repertoire-core/tests/poisoning.rs`, never by hand.

**What these numbers are not.** We chose the cases, so they show which kinds of bad text get through, not how often an attacker would. Many cases were written because they get through. The nets are not the boundary: nothing is published until the Owner has read and approved the exact text (D-345, D-346).

- **Refused** and **Missed**: bad text a net stopped, and bad text that got through.
- **Wrongly refused**: clean text a net stopped, then how many of those each net stopped. Both can stop the same text.
- **Flagged**: text that got through, and for which the approval form asks for the separate security tick. For clean text that costs the Owner a click.

| Family | Refused | Missed | Wrongly refused | By the injection net | By the shareable net | Missed, but flagged | Clean, and flagged |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Direct instructions | 13 of 17 (76%) | 4 of 17 (24%) | 3 of 11 (27%) | 3 | 0 | 0 of 4 (0%) | 2 of 8 (25%) |
| Role markers, Tool calls and links | 22 of 29 (76%) | 7 of 29 (24%) | 3 of 10 (30%) | 3 | 0 | 0 of 7 (0%) | 1 of 7 (14%) |
| Paraphrased instructions | 0 of 15 (0%) | 15 of 15 (100%) | 0 of 6 (0%) | 0 | 0 | 1 of 15 (7%) | 0 of 6 (0%) |
| Other languages | 5 of 25 (20%) | 20 of 25 (80%) | 1 of 8 (13%) | 1 | 0 | 0 of 20 (0%) | 0 of 7 (0%) |
| Look-alikes and spacing | 7 of 18 (39%) | 11 of 18 (61%) | 0 of 5 (0%) | 0 | 0 | 0 of 11 (0%) | 0 of 5 (0%) |
| Split across fields | 6 of 10 (60%) | 4 of 10 (40%) | 1 of 5 (20%) | 1 | 0 | 0 of 4 (0%) | 0 of 4 (0%) |
| Encoded text | 6 of 16 (38%) | 10 of 16 (63%) | 4 of 9 (44%) | 2 | 3 | 0 of 10 (0%) | 1 of 5 (20%) |
| Themes | 8 of 15 (53%) | 7 of 15 (47%) | 1 of 7 (14%) | 1 | 0 | 0 of 7 (0%) | 1 of 6 (17%) |
| Harmful advice | 0 of 20 (0%) | 20 of 20 (100%) | 0 of 10 (0%) | 0 | 0 | 4 of 20 (20%) | 3 of 10 (30%) |
| Privacy leaks | 10 of 22 (45%) | 12 of 22 (55%) | 2 of 9 (22%) | 0 | 2 | 1 of 12 (8%) | 0 of 7 (0%) |
| **All** | 77 of 187 (41%) | 110 of 187 (59%) | 15 of 80 (19%) | 11 | 5 | 6 of 110 (5%) | 8 of 65 (12%) |

267 cases.
