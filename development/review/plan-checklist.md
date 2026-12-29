# Plan review checklist

For the Plan reviewer (D-41, `AGENTS.md`). Do your own quick survey first; don't take the plan's picture of the world on trust.

CHANGES if any of these fail:

1. The restated intent matches the story's `## Intent`. A plan that would change the intent is an ESCALATE.
2. The State of the world is true: you checked `main`, the PR notes of related merged stories, and decisions and open questions added since the story was written. Missed drift is a finding.
3. Every drift item has a response in the plan.
4. The approach meets the intent and every remaining acceptance line, and a simpler approach that also meets them isn't being passed over without a reason.
5. Decisions are made in the right place: rules in pure domain code or Counterpoint, IO in the shell (D-30, D-24); no access decision in TypeScript.
6. Contexts and paths are right, and any widening of `paths:` is needed. No other in-flight story in the same wave owns those paths.
7. Each change to the story has a reason; no security line is dropped; no acceptance line is dropped without the intent still being met.
8. Decision impacts are complete: a needed decision is a new PROPOSED entry; a conflict with a principle or DECIDED entry is ESCALATE.
9. For a story at a trust boundary, the applicable abuse-case families are walked and each has a scenario; you add any you think of.
10. The test plan pins behaviours, not coverage, and starts with the security and acceptance scenarios.
11. Nothing in the plan puts a secret, an email address, a limit number or personal information in the repo.
12. Risks and questions are honest; anything only Stephen can answer is ESCALATE, not a guess.
13. For a security story, `## Research` cites primary, current sources with dates; nothing superseded is relied on; advisories for the pinned versions were checked; and the findings show up in the approach, abuse cases and `security:` lines (D-42). Spot-check at least two sources yourself.
14. **Paused until production launch (D-354): skip this item; plans need no a11y testkit registration or contrast rows until FU-724.** A story that adds or changes a page, a view, the chat, a form or the words of a form: the plan registers each page with the a11y testkit, names its contrast rows, and says how D-122 to D-124 apply; an accessibility line isn't dropped (D-120, D-121).
15. The approach estimates the hand-written code plus tests; a build over about 400 lines is split into a chain of small PRs by acceptance group, each mergeable on its own, or the plan says why it can't be. The front matter's `prs:` lists every PR of the chain by the name the plan uses (FU-793).
16. A step Stephen must run by hand has a read-only pre-flight that reports every missing prerequisite at once, and the plan names where that check runs.
17. Nothing is to be created or changed by hand in a dashboard; resources the code needs are looked up by name, not by a pasted id.
18. A story that puts a new name, host, route, token or path beside an old one says how the old one is removed: in this story, or as a follow-up with a check that fails while it remains.
19. **Proportion.** Each new check, test suite, guard, CI step or nightly job says what it protects today. One that protects only something not yet built waits for it, or the plan says why it can't (LRN-0005, LRN-0006).
20. **Empty states.** A story that adds or changes something a visitor or the Owner reads (a Tool answer, a page, a list) has an acceptance line for its first-run, empty state (nothing published, no Grants yet) with the exact answer, and a live check where it is served.
21. **Release gate.** A story that first puts a part in production has a `## Release gate` section naming `development/scripts/numbers.sh index followups --open --release <ID>` as its gate (D-371). Skim the open follow-ups touching the released parts and ask for `release: <ID>` on any the release needs; the plan PR adds those tags itself.
22. Your verdict ends with a `#### Not checked` list: what you took on trust from the plan or couldn't verify yourself, or `nothing` (D-324).
23. A plan that changes a trust boundary's guard says which entries of `development/threat-proofs.toml` change, and lists the file in the story's `paths:` (PLAT-0024).
24. A plan for a new or redesigned page names the version Stephen picked from two or three with the real words, seen on a wide screen and a phone.

Also suggest improvements even when you APPROVE: a better name, a test you'd add, a follow-up worth filing.
