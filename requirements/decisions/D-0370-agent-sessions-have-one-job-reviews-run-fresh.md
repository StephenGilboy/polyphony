---
group: "2026-12-17 Agent session rules"
---

### D-370 Agent sessions have one job, every review runs in a fresh session, and long sessions hand off [PROPOSED 2026-12-17; written by PLAT-0019; the Owner approved these rules on 2026-12-17; replaces the orchestrator setup where one session planned, reviewed and merged while a second built]
- **One job per session.** A session builds one story or chain, reviews one round, runs the merge lane, or tracks one list. Asked to take a second standing job, it asks for a new session instead.
- **One builder per story or chain.** It plans and builds every PR of the chain and ends when the last one merges. Its handoff is the repo: the plan, the PR notes and `development/orchestrator.md` State.
- **A fresh session per review.** Each plan review and each code review round is a new short session that starts from `development/review/reviewer-brief.md`, writes its verdict (stacked APPROVE lines end `base <sha>`, D-361), labels `merge-ready` on a code APPROVE, and ends.
- **Handoff limits.** Past about 150,000 tokens of context, or 3 days, a session writes a note from `development/templates/handoff.md`, asks for a fresh session and ends.
- **Waiting (amended 2026-12-17 by FU-749).** A wait that doesn't need the container (CI on GitHub, a review in another session, the Owner) ends the turn and schedules a wake-up. A local gate or any other process running in the container is watched inside the turn, with the longest sleeps a call allows and quiet output, because an idle container is suspended and that kills what runs in it. The first wording (end the turn for a long local gate too) was wrong for that reason.
- **Model and owner list.** Mechanical jobs (the merge lane, labelling, status lists) run on the mid tier. PRs that need the Owner reach him as one daily list, except during a release.
*Why:* a session re-reads its whole context on every step. The two long builder sessions, which also reviewed, labelled and tracked, spent most of their tokens re-reading 300,000 to 380,000 tokens of their own history, and every review in the project queued behind one of them. Single-job builders spent a steady fraction of that per merged PR, and fresh reviewers are more independent (D-41's intent).
*Alternatives:* keep one long reviewer session with a context cap (still a queue, and its memory is not in the repo); keep the rules only in private project notes (a fresh session starts from the repo, so the rules must be there).
