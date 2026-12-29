# Review checklist

BLOCKING if any of these fail:

1. Every `acceptance:` line has a test named after it, and the test fails without the change.
2. Only files matching the story's `paths:` changed (as amended by the approved plan). A file whose path joined the story after the first code commit is named under `#### Late files` in the APPROVE, or the PR can't merge (`development/review/reviewer-brief.md`).
3. No access decision (visibility, routing, claim contents or checks, grantable Scopes, expiry) is made in TypeScript (D-03, D-24).
4. No secret, email address, limit number or private profile text in the diff (D-06).
5. Every refusal path the story names is tested, and fails closed.
6. No `unwrap`/`expect`/`panic!`/`unsafe` outside tests; no new `#[allow]`; no weakened lint or test.
7. Ids and units are newtypes; wire types are generated, not hand-written.
8. New Glossary words added; code uses Glossary words.
9. Logs carry no token, email or key; the redaction test covers new fields.
10. New dependencies are justified in PR notes and pinned exactly.
11. PR notes include a Surprises section (D-19).
12. Domain modules are pure and import nothing from the shell, `cloudflare:*` or an SDK; the shell makes no decisions (D-30).
13. Code, tests and story words match the Glossary for the story's bounded context (D-31).
14. Each test names the behaviour it pins down, in domain words (D-32), and can't fail by chance (`development/implementer-brief.md`).
15. A non-Cloudflare service or tool not already listed in D-33 has its own decision (D-33).
16. A story at a trust boundary has a `security:` list; walk `development/review/abuse-cases.md` against the diff, and any family that applies without a scenario and a passing test is BLOCKING (D-35).
17. `development/backlog/plans/<ID>.md` exists and ends with a Plan review of APPROVE dated before the first test commit (D-41).
18. The code does what the approved plan says, or each difference is in the plan file with a reason; a big difference went back through plan review.
19. The story file matches what was built: changed acceptance, security, paths and Interface are updated in this PR; no security line dropped.
20. A change to `requirements/decisions.md` is a new PROPOSED entry, never an edit to an old one; any other change under `requirements/` says why in the PR notes. Either way the PR is flagged for Stephen (D-20, D-41).
21. For a security story, the code follows the plan's `## Research` findings; any dependency added or upgraded was checked against current advisories, recorded in the plan (D-42).
22. **Paused until production launch (D-354): skip this item and the accessibility pass until FU-724; don't ask for new a11y tests or snapshots.** A change to a page, a view, the chat, a form, or words shown in someone else's client (Field labels, hints, choices, refusals) passes the a11y testkit, has its ARIA snapshot updated on purpose, and has had the accessibility pass in `development/review/accessibility.md`; a failed item there is BLOCKING (D-120, D-121, D-125). No axe, html-validate or testkit rule disabled.
23. The review round ends with a `#### Not checked` list (or `nothing`), and every item the reviewer could not run or see is on it (D-324).
24. For a PR based on another PR's branch, or carrying commits of a PR that is not merged yet, the APPROVE line ends with `base <sha>`: the commit the reviewed diff was taken against (the base branch's head as reviewed), for example `### Round 1 (PR 2): APPROVE (mid tier, 2026-12-15, base 1a2b3c4)`. Without it the PR can't merge through the lane after its base squashes (D-361).
25. Any change to a check, alert, limit, audit path, guard or CI security step is named in the verdict with its effect (stricter, weaker or the same, and what could now go unseen), even when it looks like a fix or a tidy-up. A weakening the PR notes don't name and explain is BLOCKING, and so is one whose reason doesn't hold up; item 6 still refuses a weakened lint or test, explained or not. Never write a limit's number (D-06) (FU-844).
26. A change that adds, moves, replaces or removes a trust boundary's guard, or the test or setting that proves one, updates `development/threat-proofs.toml` in the same PR (PLAT-0024). The lint sees that a named proof is there; you judge whether it proves the guard. An entry dropped, or turned to `unproven`, without a reason in the PR notes is BLOCKING.
27. A change to the public chat's system prompt, callable models, Tool loop or Tool set: say whether `edge/workers/overture/evals/reports/` holds a live report whose digest and chat model ids match the changed code. Without one, list that under `#### Not checked`. It never blocks (OVT-0014).

Copilot also reviews every PR (a repository ruleset requests it on each push; `.github/copilot-instructions.md` points it at this checklist). Its comments are a third input: the Implementer answers each one, fixing it or saying why not in the PR notes, before the code review verdict. They never block a merge on their own.
