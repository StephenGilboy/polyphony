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
14. A story that adds or changes a page, a view, the chat, a form or the words of a form: the plan registers each page with the a11y testkit, names its contrast rows, and says how D-122 to D-124 apply; an accessibility line isn't dropped (D-120, D-121).

Also suggest improvements even when you APPROVE: a better name, a test you'd add, a follow-up worth filing.
