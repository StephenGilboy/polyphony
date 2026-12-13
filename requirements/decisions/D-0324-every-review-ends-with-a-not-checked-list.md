---
group: "2026-12-12 Review evidence (PLAT-0014)"
---

### D-324 Every review ends with a Not checked list, and the squash message carries it [PROPOSED 2026-12-12; written by PLAT-0014; amends AGENTS.md's Reviewer and Plan reviewer output and D-43's message sections]
Under the verdict line, `#### Not checked` lists what the reviewer could not verify (a step that couldn't run, live-only behaviour, an outside shape taken on trust, a path no test reaches), or says `nothing`. `build-merge-message.py` refuses a code review dated on or after `NOT_CHECKED_FROM` without one, and the message gets a `Not checked:` line under Reviews.
*Why:* agent reviewers sound equally sure about what they checked and what they didn't; the Owner needs to see the gaps.
